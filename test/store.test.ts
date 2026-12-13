import { describe, expect, it } from "vitest"
import { mkdtemp, readFile, writeFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { inspect, merge, mutate, normalizeModels, parseJsonc, presetModels, preview, revision, save } from "../src/store.js"
import { snapshot as snapshotSchema } from "../src/rpc.js"

const bundled = JSON.stringify({ activePreset: "base", presets: { base: { fast: { model: "acme/a" }, medium: { model: "acme/b" }, heavy: { model: "acme/c" } } } })
const models = normalizeModels([{ providerID: "acme", id: "d", name: "D", cost: [{ input: 1 }], limit: { context: 123 }, capabilities: { tools: true } }])
const presets = presetModels(parseJsonc(bundled))

describe("router overrides", () => {
  it("parses JSONC and rejects malformed input", () => {
    expect(parseJsonc('{ // note\n "activePreset": "base", }').activePreset).toBe("base")
    expect(() => parseJsonc('{"bad": ]}')).toThrow("Invalid JSONC")
  })
  it("edits only the requested leaf, retaining comments and unrelated settings", () => {
    const text = '{\n  // pinned\n  "other": { "keep": true },\n  "presets": { "base": { "fast": { "model": "acme/a", "effort": "high" } } },\n}\n'
    const changed = mutate(text, { kind: "model", preset: "base", tier: "fast", model: "acme/d" }, presets, models)
    expect(changed).toContain("// pinned")
    expect(changed).toContain('"effort": "high"')
    expect(changed).toContain('"other": { "keep": true }')
    expect(parseJsonc(changed).presets).toEqual({ base: { fast: { model: "acme/d", effort: "high" } } })
  })
  it("validates presets, tiers, and available model IDs", () => {
    expect(() => mutate("{}", { kind: "preset", preset: "missing" }, presets, models)).toThrow("Unknown preset")
    expect(() => mutate("{}", { kind: "model", preset: "base", tier: "fast", model: "invalid" }, presets, models)).toThrow("provider/model")
    expect(() => mutate("{}", { kind: "model", preset: "base", tier: "fast", model: "acme/unknown" }, presets, models)).toThrow("available model")
    const nested = normalizeModels([{ providerID: "lmstudio", id: "google/gemma-3-12b" }])
    const changed = mutate("{}", { kind: "model", preset: "base", tier: "fast", model: "lmstudio/google/gemma-3-12b" }, presets, nested)
    expect(presetModels(parseJsonc(changed)).base?.fast).toBe("lmstudio/google/gemma-3-12b")
  })
  it("refuses to apply a preset with missing or unassigned models, but permits repairing a lane", () => {
    expect(() => mutate("{}", { kind: "preset", preset: "base" }, presets, models)).toThrow("base/fast: unavailable model acme/a")
    const available = normalizeModels(["a", "b", "c", "d"].map((id) => ({ providerID: "acme", id })))
    expect(parseJsonc(mutate("{}", { kind: "preset", preset: "base" }, presets, available)).activePreset).toBe("base")
    expect(() => mutate("{}", { kind: "preset", preset: "incomplete" }, { incomplete: { fast: "acme/d" } }, models)).toThrow("medium: unavailable model (unassigned)")
    // Other broken lanes must not prevent incremental, explicitly chosen repairs.
    expect(presetModels(parseJsonc(mutate("{}", { kind: "model", preset: "base", tier: "fast", model: "acme/d" }, presets, models))).base?.fast).toBe("acme/d")
    for (const change of [{ kind: "preset", preset: "base" }, { kind: "model", preset: "base", tier: "fast", model: "acme/d" }] as const) {
      expect(() => mutate("{}", change, presets, [])).toThrow("Catalog unavailable or empty")
    }
  })
  it("rejects missing models and catalog loss at preview/save without writes, backups or fallback", async () => {
    const dir = await mkdtemp(join(tmpdir(), "router-unavailable-"))
    const path = join(dir, "overrides.jsonc")
    const original = `${bundled}\n`
    try {
      await writeFile(path, original)
      const before = await inspect(path, bundled, models, dir, join(dir, "missing-state.json"))
      const attempts = [
        { change: { kind: "model", preset: "base", tier: "fast", model: "acme/a" } as const, catalog: models, error: "available model catalog" },
        { change: { kind: "preset", preset: "base" } as const, catalog: models, error: "unavailable model" },
        { change: { kind: "model", preset: "base", tier: "fast", model: "acme/d" } as const, catalog: [], error: "Catalog unavailable" },
        { change: { kind: "preset", preset: "base" } as const, catalog: [], error: "Catalog unavailable" },
      ]
      for (const { change, catalog, error } of attempts) {
        await expect(preview(path, before.revision, change, presets, catalog)).rejects.toThrow(error)
        await expect(save(path, before.revision, change, presets, catalog)).rejects.toThrow(error)
        expect(await readFile(path, "utf8")).toBe(original)
        expect(await readdir(dir)).toEqual(["overrides.jsonc"])
      }
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
  it("normalizes actual metadata without pretending to have benchmarks", () => {
    expect(models[0]).toMatchObject({ ref: "acme/d", cost: [{ input: 1 }], limit: { context: 123 }, capabilities: { tools: true }, variants: [] })
    expect(models[0]?.benchmark).toContain("Not supplied")
    expect(normalizeModels([{ id: "broken" }])).toEqual([])
  })
  it("encodes and decodes an inspect snapshot with the installed RPC output schema", async () => {
    const dir = await mkdtemp(join(tmpdir(), "router-inspect-"))
    try {
      const unsafe = normalizeModels([{ providerID: "acme", id: "d", name: "D", cost: [Number.NaN, undefined, 5n], limit: { context: Infinity, missing: undefined }, capabilities: new Map([["tools", true]]) }])
      const result = await inspect(join(dir, "overrides.jsonc"), bundled, unsafe, dir, join(dir, "absent-state.json"))
      expect(Object.hasOwn(result, "statePreset")).toBe(false)
      expect(Object.hasOwn(result, "projectOverride")).toBe(false)
      const wire = JSON.stringify({ output: snapshotSchema.parse(result) })
      expect(JSON.parse(wire).output.models[0].cost).toEqual([null, null, null])
      expect(snapshotSchema.parse(JSON.parse(wire).output)).toEqual(result)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
  it("merges configured guy-openai without deleting bundled presets", () => {
    const merged = merge(parseJsonc(bundled), { activePreset: "guy-openai", presets: { "guy-openai": { fast: { model: "acme/d" } } } })
    expect(presetModels(merged)).toMatchObject({ base: { heavy: "acme/c" }, "guy-openai": { fast: "acme/d" } })
  })
  it("backs up and atomically saves; rejects stale revisions without overwriting external edits", async () => {
    const dir = await mkdtemp(join(tmpdir(), "router-configurator-"))
    const path = join(dir, "overrides.jsonc")
    try {
      await writeFile(path, '{\n  // keep\n  "activePreset": "base"\n}\n')
      const text = await readFile(path, "utf8")
      const snapshot = await inspect(path, bundled, models, dir, join(dir, "absent-state.json"))
      const result = await save(path, snapshot.revision, { kind: "model", preset: "base", tier: "fast", model: "acme/d" }, presets, models)
      expect(await readFile(result.backup, "utf8")).toBe(text)
      expect(await readFile(path, "utf8")).toContain("// keep")
      await writeFile(path, "{\"external\":true}")
      await expect(save(path, result.revision, { kind: "preset", preset: "base" }, presets, models)).rejects.toThrow("Conflict")
      expect(await readFile(path, "utf8")).toContain("external")
      expect(revision(text, 0)).not.toBe(result.revision)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
  it("previews updates without creating a file or changing assignments", async () => {
    const dir = await mkdtemp(join(tmpdir(), "router-preview-"))
    const path = join(dir, "overrides.jsonc")
    try {
      const before = await inspect(path, bundled, models, dir, join(dir, "missing.json"))
      expect(await preview(path, before.revision, { kind: "model", preset: "base", tier: "fast", model: "acme/d" }, before.presets, models)).toEqual({ valid: true, changed: true })
      await expect(readFile(path, "utf8")).rejects.toMatchObject({ code: "ENOENT" })
      await expect(preview(path, "stale", { kind: "preset", preset: "base" }, before.presets, models)).rejects.toThrow("Conflict")
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
