import type { ModelEntry } from "./store.js"

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function finite(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return undefined
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : undefined
}

export interface Price { input?: number; output?: number; read?: number; write?: number; tier?: number }
/** V2 returns a cost array of per-million-USD rate objects; older adapters can return an object. */
export function prices(raw: unknown): Price[] {
  const entries = Array.isArray(raw) ? raw : raw === null || raw === undefined ? [] : [raw]
  return entries.flatMap((entry) => {
    const row = record(entry)
    if (!Object.keys(row).length) return []
    const cache = record(row.cache)
    return [{ input: finite(row.input), output: finite(row.output), read: finite(cache.read ?? row.cacheRead),
      write: finite(cache.write ?? row.cacheWrite), tier: finite(record(row.tier).size) }]
  })
}

export function money(value: number | undefined): string {
  if (value === undefined) return "unavailable"
  if (value === 0) return "$0"
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: value < 0.001 ? 8 : value < 1 ? 5 : 3 })}`
}

export function costText(raw: unknown): string {
  const rates = prices(raw)
  if (!rates.length) return "Pricing unavailable (not supplied)"
  return rates.map((rate) => `${rate.tier === undefined ? "Base" : `Context >${compact(rate.tier)} tokens`}: ${money(rate.input)} /1M input; ${money(rate.output)} /1M output${rate.read === undefined ? "" : `; ${money(rate.read)} /1M cache read`}${rate.write === undefined ? "" : `; ${money(rate.write)} /1M cache write`}`).join(" | ")
}

export function compact(value: number | undefined): string {
  if (value === undefined) return "unavailable"
  if (value >= 1_000_000) return `${+(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${+(value / 1_000).toFixed(1)}K`
  return String(value)
}

export function contextTokens(raw: unknown): number | undefined { return finite(record(raw).context) }

export function badges(raw: unknown): string {
  const value = record(raw)
  const input = Array.isArray(value.input) ? value.input.filter((item): item is string => typeof item === "string") : []
  const output = Array.isArray(value.output) ? value.output.filter((item): item is string => typeof item === "string") : []
  return [value.tools === true ? "TOOLS" : value.tools === false ? "NO TOOLS" : "TOOLS ?",
    ...input.map((item) => `IN:${item.toUpperCase()}`), ...output.filter((item) => item !== "text").map((item) => `OUT:${item.toUpperCase()}`)].join("  ")
}

/** Both bars use the same maximum, so lengths compare across models and directions. */
export function costBar(value: number | undefined, maximum: number, width: number): string {
  if (value === undefined) return "?".padEnd(Math.max(1, width), ".")
  const size = Math.max(1, Math.floor(width))
  const filled = value === 0 ? 0 : Math.max(1, Math.round(value / Math.max(maximum, value) * size))
  return "#".repeat(filled) + "-".repeat(size - filled)
}

export function scale(models: readonly ModelEntry[]): number {
  return Math.max(0, ...models.flatMap((model) => prices(model.cost).flatMap((price) => [price.input ?? 0, price.output ?? 0])))
}

export function layout(width: number): "wide" | "compact" | "narrow" {
  return width >= 105 ? "wide" : width >= 72 ? "compact" : "narrow"
}

export function clip(text: string, width: number): string {
  const size = Math.max(0, Math.floor(width))
  return text.length > size ? `${text.slice(0, Math.max(0, size - 1))}~` : text
}
