import { describe, expect, it } from "vitest"
import { badges, clip, compact, contextTokens, costBar, costText, finite, layout, money, prices, scale } from "../src/display.js"
import { normalizeModels } from "../src/store.js"
import { snapshot } from "../src/rpc.js"

// Samples from installed V2 inspect: subscription cost:[], free catalog cost:[{...}].
const live = [
  { providerID: "openai", id: "gpt-6-sol", name: "GPT-6 Sol", cost: [],
    limit: { context: 400000, input: 272000, output: 128000 },
    capabilities: { tools: true, input: ["text", "image", "pdf"], output: ["text"] }, variants: [{ id: "fast" }] },
  { providerID: "opencode", id: "beam-free", name: "Beam Free",
    cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
    limit: { context: 1048576, output: 131072 }, capabilities: { tools: true, input: ["text"], output: ["text"] }, variants: [] },
]

describe("price and dashboard display", () => {
  it("renders live missing/free pricing honestly, with explicit units", () => {
    expect(costText(live[0].cost)).toBe("Pricing unavailable (not supplied)")
    expect(costText(live[1].cost)).toBe("Base: $0 /1M input; $0 /1M output; $0 /1M cache read; $0 /1M cache write")
    expect(normalizeModels(live)[0]?.variants).toEqual(["fast"])
  })
  it("supports tiered/object/string/null/zero and avoids malformed values", () => {
    const cost = [{ input: "1.25", output: 3, cache: { read: "0.05", write: null } },
      { tier: { type: "context", size: 200000 }, input: 2, output: 5 }]
    expect(costText(cost)).toContain("$1.25 /1M input; $3 /1M output; $0.05 /1M cache read")
    expect(costText(cost)).toContain("Context >200K tokens: $2 /1M input")
    expect(prices({ input: 0, output: "0" })).toEqual([{ input: 0, output: 0, read: undefined, write: undefined, tier: undefined }])
    expect(finite("")).toBeUndefined()
    expect(finite(-1)).toBeUndefined()
    expect(money(undefined)).toBe("unavailable")
    expect(costText([{ input: "oops", output: { bogus: 4 }, cache: {} }])).not.toMatch(/NaN|undefined|\[object Object\]/)
  })
  it("scales both rates on one comparable axis and treats zero as zero", () => {
    const models = normalizeModels([...live, { ...live[0], id: "paid", cost: [{ input: 1, output: 4 }] }])
    expect(scale(models)).toBe(4)
    expect(costBar(0, 4, 8)).toBe("--------")
    expect(costBar(1, 4, 8)).toBe("##------")
    expect(costBar(4, 4, 8)).toBe("########")
    expect(costBar(undefined, 4, 8)).toBe("?.......")
  })
  it("handles narrow terminals, context, and capability labels", () => {
    expect([45, 80, 120].map(layout)).toEqual(["narrow", "compact", "wide"])
    expect(clip("abcdefgh", 5)).toBe("abcd~")
    expect(compact(contextTokens(live[0].limit))).toBe("400K")
    expect(badges(live[0].capabilities)).toContain("IN:PDF")
  })
  it("serializes normalized inspect output without invalid JSON numbers/objects", () => {
    const models = normalizeModels([...live, { ...live[0], id: "odd", cost: [{ input: NaN, output: Infinity, cache: new Map([["read", undefined]]) }], limit: { context: Infinity } }])
    const data = snapshot.parse({ revision: "r", activePreset: "base", effectivePreset: "base", presets: { base: { fast: models[0]!.ref } }, models, warning: "" })
    const encoded = JSON.stringify(data)
    expect(encoded).not.toMatch(/NaN|Infinity|undefined|\[object Object\]/)
    expect(snapshot.parse(JSON.parse(encoded))).toEqual(data)
  })
  it("preserves catalog failure and exact configured refs across the RPC boundary", () => {
    const data = snapshot.parse({ revision: "r", activePreset: "base", effectivePreset: "base",
      presets: { base: { fast: "removed/actual", medium: "other/missing" } }, models: [], warning: "", catalogError: "Catalog request failed" })
    expect(snapshot.parse(JSON.parse(JSON.stringify(data)))).toEqual(data)
    expect(data.presets.base?.fast).toBe("removed/actual")
    expect(data.catalogError).toBe("Catalog request failed")
  })
})
