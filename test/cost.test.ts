import { describe, expect, it } from "vitest"
import { economics, apiBlend, apiIndex } from "../src/cost.js"
import { inspect, normalizeModels } from "../src/store.js"
import { snapshot } from "../src/rpc.js"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const models = normalizeModels([
  { providerID: "openai", id: "gpt-6-sol", cost: [] },
  { providerID: "openai", id: "gpt-6-sol-fast", cost: [] },
  { providerID: "openai", id: "gpt-6-luna", cost: [] },
  { providerID: "lmstudio", id: "google/gemma-4-26b-a4b", cost: [] },
  { providerID: "opencode", id: "beam-free", cost: [{ input: 0, output: 0 }] },
  { providerID: "opencode", id: "invented-free", cost: [{ input: 0, output: 0 }] },
  { providerID: "opencode", id: "priced-base", cost: [{ input: 1, output: 2, cache: { read: 0.1, write: 0.5 } }] },
  { providerID: "opencode", id: "priced-double", cost: [{ input: 2, output: 4 }] },
])
const by = (ref: string) => models.find((model) => model.ref === ref)!

describe("separate cost modes", () => {
  it("keeps local compute, documented promotional routes, unknown and subscription aliases distinct", () => {
    expect(by("lmstudio/google/gemma-4-26b-a4b").economics?.mode.kind).toBe("local-compute")
    expect(by("lmstudio/google/gemma-4-26b-a4b").economics?.mode.evidence.label).toContain("hardware/electricity not estimated")
    expect(by("opencode/beam-free").economics?.mode.kind).toBe("promotional-free")
    expect(by("opencode/invented-free").economics?.mode.kind).toBe("unknown")
    expect(by("openai/gpt-6-sol").economics?.quota?.evidence.label).toContain("unpublished")
    expect(by("openai/gpt-6-sol").economics?.mode.kind).toBe("unknown")
    expect(by("opencode/priced-base").economics?.mode.kind).toBe("api-usd")
    expect(economics({ ...by("opencode/beam-free"), ref: "opencode/missing", cost: [] }).mode.kind).toBe("unknown")
  })

  it("normalizes only comparable API rates to an explicit visible baseline", () => {
    const base = by("opencode/priced-base")
    expect(apiBlend(base)).toBeCloseTo(1.2)
    expect(apiIndex(base, base)).toBe(1)
    expect(apiIndex(by("opencode/priced-double"), base)).toBe(2)
    expect(apiIndex(by("openai/gpt-6-sol"), base)).toBeUndefined()
    expect(apiIndex(by("opencode/beam-free"), base)).toBeUndefined()
    expect(apiIndex(base, undefined)).toBeUndefined()
    const zero = normalizeModels([{ providerID: "acme", id: "zero", cost: [{ input: 0, output: 0 }] }])[0]!
    expect(apiIndex(base, zero)).toBeUndefined()
    const partial = normalizeModels([{ providerID: "acme", id: "partial", cost: [{ input: 1 }] }])[0]!
    expect(apiIndex(partial, base)).toBeUndefined()
  })

  it("maps effective router weights by exact model ID, tier and preset, without alias inheritance", async () => {
    const dir = await mkdtemp(join(tmpdir(), "router-cost-"))
    try {
      const path = join(dir, "overrides.jsonc")
      const bundled = JSON.stringify({ activePreset: "bundled", presets: { bundled: { fast: { model: "openai/gpt-6-sol-fast", costRatio: 5 } } } })
      await writeFile(path, JSON.stringify({ activePreset: "custom", presets: { custom: {
        fast: { model: "openai/gpt-6-luna", costRatio: 1 },
        medium: { model: "openai/gpt-6-sol", costRatio: 2 },
        heavy: { model: "openai/gpt-6-sol", costRatio: 7 },
      } } }))
      const data = await inspect(path, bundled, models, dir, join(dir, "missing-state.json"))
      const find = (ref: string) => data.models.find((model) => model.ref === ref)!
      expect(find("openai/gpt-6-sol").economics?.routerWeights.map((item) => [item.preset, item.tier, item.value])).toEqual([
        ["custom", "medium", 2], ["custom", "heavy", 7],
      ])
      expect(find("openai/gpt-6-sol-fast").economics?.routerWeights.map((item) => item.value)).toEqual([5])
      expect(find("openai/gpt-6-luna").economics?.routerWeights[0]?.evidence.label).toBe("Configured estimate — not provider billing")
      expect(find("opencode/priced-base").economics?.routerWeights).toEqual([])
      const encoded = JSON.stringify(snapshot.parse(data))
      expect(snapshot.parse(JSON.parse(encoded)).models.find((model) => model.ref === "openai/gpt-6-sol")?.economics.routerWeights[0]?.value).toBe(2)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
