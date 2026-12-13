import { prices } from "./display.js"
import type { ModelEntry } from "./store.js"

export const RETRIEVED = "2026-11-07"
export const ZEN_DOC = "https://opencode.ai/v2/docs/console/models"
export const CODEX_DOC = "https://developers.openai.com/codex/pricing"
export const LOCAL_DOC = "https://lmstudio.ai/docs/developer/core/server"

export interface Evidence {
  label: string
  source: string
  confidence: "verified" | "configured" | "unpublished" | "unknown"
  retrieved?: string
  effective?: string
}
export type CostMode =
  | { kind: "api-usd"; evidence: Evidence }
  | { kind: "promotional-free"; evidence: Evidence }
  | { kind: "local-compute"; evidence: Evidence }
  | { kind: "unknown"; evidence: Evidence }
export interface RouterWeight { preset: string; tier: string; value: number; evidence: Evidence }
export interface QuotaWeight { kind: "provider-quota"; value?: number; evidence: Evidence }
export interface Economics { mode: CostMode; routerWeights: RouterWeight[]; quota?: QuotaWeight }

// Exact route IDs present in the official Console pricing table and free-model section.
// Never treat a suffix or another provider's identically named model as evidence.
const freeRoutes = new Set([
  "beam-free", "big-pickle", "crouton-alpha-free", "deepseek-v4.1-flash-free",
  "flint-40b-free", "glm-5.3-flash-free", "iceman-free", "inkling-2-small-free",
  "mimo-v2.6-flash-free", "nemotron-3-ultra-free", "nemotron-3.5-lightning-free",
  "nemotron-3.5-super-vl-free", "jev-1.13-free",
])

export function economics(model: ModelEntry, weights: readonly RouterWeight[] = []): Economics {
  const { ref } = model
  const rates = prices(model.cost)
  const priced = rates.some((rate) => rate.input !== undefined || rate.output !== undefined || rate.read !== undefined || rate.write !== undefined)
  const zero = priced && rates.every((rate) => rate.input === 0 && rate.output === 0)
  let mode: CostMode
  if (ref.startsWith("lmstudio/")) mode = { kind: "local-compute", evidence: {
    label: "Local compute — API charge none; hardware/electricity not estimated", source: LOCAL_DOC, confidence: "verified", retrieved: RETRIEVED,
  } }
  else if (ref.startsWith("opencode/") && freeRoutes.has(ref.slice("opencode/".length)) && zero) mode = {
    kind: "promotional-free", evidence: { label: "Promotional free route (limited time; availability may change)", source: ZEN_DOC, confidence: "verified", retrieved: RETRIEVED },
  }
  else if (priced && !zero && rates.some((rate) => rate.input !== undefined && rate.output !== undefined)) mode = {
    kind: "api-usd", evidence: { label: "Catalog API rates in USD per 1M tokens (route-specific; not subscription usage)", source: "OpenCode live model catalog", confidence: "configured", retrieved: RETRIEVED },
  }
  else mode = { kind: "unknown", evidence: { label: "Billing unavailable; missing rates or unverified zero-price route", source: "OpenCode live model catalog", confidence: "unknown", retrieved: RETRIEVED } }
  return {
    mode, routerWeights: [...weights],
    ...(ref.startsWith("openai/") ? { quota: { kind: "provider-quota" as const, evidence: {
      label: "Provider quota weight: unpublished (for this exact catalog alias and subscription mode)", source: CODEX_DOC,
      confidence: "unpublished" as const, retrieved: RETRIEVED,
    } } } : {}),
  }
}

/** Compare API rates only: 800k uncached input + 200k output tokens, same route and pricing tier. */
export function apiBlend(model: ModelEntry): number | undefined {
  if (model.economics?.mode.kind !== "api-usd") return undefined
  const rate = prices(model.cost)[0]
  if (rate?.input === undefined || rate.output === undefined) return undefined
  return rate.input * 0.8 + rate.output * 0.2
}

export function apiIndex(model: ModelEntry, baseline: ModelEntry | undefined): number | undefined {
  const value = apiBlend(model)
  const base = baseline && apiBlend(baseline)
  return value === undefined || base === undefined || base <= 0 ? undefined : value / base
}
