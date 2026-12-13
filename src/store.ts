import { createHash, randomUUID } from "node:crypto"
import { readFile, writeFile, copyFile, open, rename, rm, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { existsSync } from "node:fs"
import { applyEdits, modify, parse, ParseError, printParseErrorCode } from "jsonc-parser"
import { economics, type Economics, type RouterWeight, RETRIEVED } from "./cost.js"

export const configDirectory = join(homedir(), ".config", "opencode")
export const overridesPath = join(configDirectory, "opencode-model-router.overrides.jsonc")
export const statePath = join(configDirectory, "opencode-model-router.state.json")
export const tiers = ["fast", "medium", "heavy"] as const
export type Tier = typeof tiers[number]
export type Change = { kind: "preset"; preset: string } | { kind: "model"; preset: string; tier: Tier; model: string }
export interface ModelEntry {
  ref: string
  name: string
  cost: JsonValue
  limit: JsonValue
  capabilities: JsonValue
  benchmark: string
  variants: string[]
  economics?: Economics
}
export type JsonValue = null | boolean | string | number | JsonValue[] | { [key: string]: JsonValue }

/** Make provider metadata safe for both JSON transport and the RPC output codec. */
export function jsonValue(value: unknown): JsonValue {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (Array.isArray(value)) return value.map(jsonValue)
  if (typeof value === "object") {
    if (value instanceof Date) return Number.isFinite(value.valueOf()) ? value.toISOString() : null
    if (value instanceof Map) return Object.fromEntries([...value].filter(([key]) => typeof key === "string").map(([key, item]) => [key, jsonValue(item)]))
    const result: Record<string, JsonValue> = {}
    for (const [key, item] of Object.entries(value)) if (item !== undefined && typeof item !== "function" && typeof item !== "symbol") result[key] = jsonValue(item)
    return result
  }
  return null
}
export interface Snapshot {
  revision: string
  activePreset: string
  effectivePreset: string
  statePreset?: string
  projectOverride?: string
  presets: Record<string, Record<string, string>>
  models: ModelEntry[]
  catalogError?: string
  warning: string
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function parseJsonc(text: string): Record<string, unknown> {
  const errors: ParseError[] = []
  const value: unknown = parse(text, errors, { allowTrailingComma: true })
  if (errors.length) throw new Error(`Invalid JSONC: ${printParseErrorCode(errors[0]!.error)} at ${errors[0]!.offset}`)
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Router overrides must be an object")
  return value as Record<string, unknown>
}

export function revision(text: string, mtimeMs: number): string {
  return `${mtimeMs}:${createHash("sha256").update(text).digest("hex")}`
}

async function source(path: string): Promise<{ text: string; revision: string }> {
  try {
    const before = await stat(path)
    const text = await readFile(path, "utf8")
    const after = await stat(path)
    if (before.mtimeMs !== after.mtimeMs || before.size !== after.size) throw new Error("File changed while reading; retry")
    return { text, revision: revision(text, after.mtimeMs) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { text: "{}\n", revision: revision("{}\n", 0) }
    throw error
  }
}

export function mutate(text: string, change: Change, presets: Record<string, Record<string, string>>, models: readonly ModelEntry[]): string {
  parseJsonc(text)
  if (!Object.hasOwn(presets, change.preset)) throw new Error("Unknown preset")
  if (!models.length) throw new Error("Catalog unavailable or empty; cannot validate changes. Reopen when available.")
  let path: (string | number)[]
  let value: string
  if (change.kind === "preset") {
    for (const tier of tiers) {
      const ref = presets[change.preset]![tier]
      if (!ref || !models.some((model) => model.ref === ref)) throw new Error(`${change.preset}/${tier}: unavailable model ${ref ?? "(unassigned)"}; choose an available replacement before applying this preset`)
    }
    path = ["activePreset"]
    value = change.preset
  } else {
    if (!tiers.includes(change.tier)) throw new Error("Unknown tier")
    if (!Object.hasOwn(presets[change.preset]!, change.tier)) throw new Error("Preset does not define this tier")
    if (!/^[^\s/#]+\/[^\s/#]+(?:\/[^\s/#]+)*$/.test(change.model)) throw new Error("Model must have provider/model format")
    if (!models.some((model) => model.ref === change.model)) throw new Error("Model is not in OpenCode's available model catalog")
    path = ["presets", change.preset, change.tier, "model"]
    value = change.model
  }
  // JSONC edits target only the requested leaf; unrelated keys, whitespace and comments survive.
  const updated = applyEdits(text, modify(text, path, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } }))
  const parsed = parseJsonc(updated)
  if (change.kind === "model" && object(object(object(parsed.presets)[change.preset])[change.tier]).model !== value) throw new Error("Mutation failed")
  if (change.kind === "preset" && parsed.activePreset !== value) throw new Error("Mutation failed")
  // Keep the old tree otherwise intact; jsonc-parser's edits should not replace subtrees.
  return updated
}

export function normalizeModels(models: readonly unknown[]): ModelEntry[] {
  return models.flatMap((raw) => {
    const m = object(raw)
    const provider = m.providerID
    const id = m.id
    if (typeof provider !== "string" || typeof id !== "string") return []
    const entry: ModelEntry = {
      ref: `${provider}/${id}`,
      name: typeof m.name === "string" ? m.name : id,
      cost: jsonValue(m.cost),
      limit: jsonValue(m.limit),
      capabilities: jsonValue(m.capabilities),
      benchmark: "Not supplied by OpenCode; no live benchmark data",
      variants: Array.isArray(m.variants) ? m.variants.flatMap((variant) => {
        const id = object(variant).id
        return typeof id === "string" ? [id] : []
      }) : [],
    }
    entry.economics = economics(entry)
    return [entry]
  }).sort((a, b) => a.ref.localeCompare(b.ref))
}

export function merge(base: Record<string, unknown>, overlay: Record<string, unknown>): Record<string, unknown> {
  const result = { ...base }
  for (const [key, value] of Object.entries(overlay)) {
    result[key] = value && typeof value === "object" && !Array.isArray(value) && result[key] && typeof result[key] === "object" && !Array.isArray(result[key])
      ? merge(object(result[key]), object(value)) : value
  }
  return result
}

export function presetModels(config: Record<string, unknown>): Record<string, Record<string, string>> {
  return Object.fromEntries(Object.entries(object(config.presets)).map(([name, raw]) => [name,
    Object.fromEntries(Object.entries(object(raw)).filter(([, tier]) => typeof object(tier).model === "string")
      .map(([tier, info]) => [tier, object(info).model as string]))]))
}

export function projectOverride(directory: string): string | undefined {
  // Match router v2.9.1: nearest .opencode file, stop at repo marker, home, or 16 levels.
  let dir = directory
  for (let depth = 0; depth < 16; depth++) {
    const repo = [".git", ".hg", ".svn"].some((marker) => existsSync(join(dir, marker)))
    if (dir === homedir() && !repo) return undefined
    const file = join(dir, ".opencode", "opencode-model-router.overrides.jsonc")
    if (existsSync(file)) return file
    if (repo || dir === homedir() || dirname(dir) === dir) return undefined
    dir = dirname(dir)
  }
  return undefined
}

export async function inspect(path: string, bundled: string, models: ModelEntry[], directory: string, stateFile = statePath): Promise<Snapshot> {
  const current = await source(path)
  const global = parseJsonc(current.text)
  const project = projectOverride(directory)
  const projectData = project ? parseJsonc(await readFile(project, "utf8")) : {}
  const combined = merge(merge(parseJsonc(bundled), global), projectData)
  const presets = presetModels(combined)
  const weights = new Map<string, RouterWeight[]>()
  for (const [preset, raw] of Object.entries(object(combined.presets))) for (const [tier, info] of Object.entries(object(raw))) {
    const entry = object(info)
    const ref = entry.model
    const ratio = entry.costRatio
    if (typeof ref !== "string" || typeof ratio !== "number" || !Number.isFinite(ratio) || ratio <= 0) continue
    const configured = object(object(global.presets)[preset])
    const local = object(object(projectData.presets)[preset])
    const origin = Object.hasOwn(object(local[tier]), "costRatio") ? project ?? path
      : Object.hasOwn(object(configured[tier]), "costRatio") ? path : "opencode-model-router/tiers.json"
    weights.set(ref, [...(weights.get(ref) ?? []), { preset, tier, value: ratio, evidence: {
      label: "Configured estimate — not provider billing", source: origin,
      confidence: "configured", retrieved: RETRIEVED,
    } }])
  }
  const activePreset = String(combined.activePreset ?? "")
  let state: Record<string, unknown> = {}
  try { state = parseJsonc(await readFile(stateFile, "utf8")) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  const statePreset = typeof state.activePreset === "string" ? state.activePreset : undefined
  const resolvedState = statePreset && Object.keys(presets).find((name) => name.toLowerCase() === statePreset.trim().toLowerCase())
  return {
    revision: current.revision, activePreset, effectivePreset: resolvedState ?? activePreset,
    ...(statePreset === undefined ? {} : { statePreset }),
    ...(project === undefined ? {} : { projectOverride: project }),
    presets, models: models.map((model) => ({ ...model, economics: economics(model, weights.get(model.ref)) })),
    warning: [resolvedState ? "Runtime state (/preset) overrides the configured active preset." : statePreset ? `Runtime state references unknown preset ${statePreset}; router falls back to configured preset.` : "",
      project ? "Project overrides take precedence over global overrides; this editor writes only global overrides." : "",
      "Router may require /router-reload; this plugin does not invoke its private refresh API."].filter(Boolean).join(" "),
  }
}

export async function save(path: string, expected: string, change: Change, presets: Record<string, Record<string, string>>, models: ModelEntry[]): Promise<{ revision: string; backup: string }> {
  // O_EXCL serializes companion instances. External edits are rejected by the revision check.
  const lock = `${path}.configurator.lock`
  const handle = await open(lock, "wx")
  let temp: string | undefined
  try {
    const current = await source(path)
    if (current.revision !== expected) throw new Error("Conflict: overrides changed externally; reopen configurator before saving")
    const updated = mutate(current.text, change, presets, models)
    const backup = `${path}.backup-${new Date().toISOString().replaceAll(":", "-")}-${randomUUID()}`
    if (current.revision !== revision("{}\n", 0)) await copyFile(path, backup)
    else await writeFile(backup, current.text, { flag: "wx" })
    temp = `${path}.tmp-${randomUUID()}`
    await writeFile(temp, updated, { encoding: "utf8", flag: "wx" })
    const latest = await source(path)
    if (latest.revision !== expected) throw new Error("Conflict: overrides changed while saving; backup retained")
    await rename(temp, path)
    temp = undefined
    return { revision: (await source(path)).revision, backup }
  } finally {
    if (temp) await rm(temp, { force: true })
    await handle.close()
    await rm(lock, { force: true })
  }
}

/** Validate against the current file and catalog, without touching the filesystem. */
export async function preview(path: string, expected: string, change: Change, presets: Record<string, Record<string, string>>, models: ModelEntry[]): Promise<{ valid: true; changed: boolean }> {
  const current = await source(path)
  if (current.revision !== expected) throw new Error("Conflict: overrides changed externally; reopen configurator before saving")
  return { valid: true, changed: mutate(current.text, change, presets, models) !== current.text }
}
