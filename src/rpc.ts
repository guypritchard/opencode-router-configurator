import { Rpc } from "@opencode/plugin/rpc"
import { z } from "zod"

const model = z.object({
  ref: z.string(), name: z.string(), cost: z.json(), limit: z.json(),
  capabilities: z.json(), benchmark: z.string(),
  variants: z.array(z.string()),
  economics: z.object({
    mode: z.object({ kind: z.enum(["api-usd", "promotional-free", "local-compute", "unknown"]), evidence: z.object({
      label: z.string(), source: z.string(), confidence: z.enum(["verified", "configured", "unpublished", "unknown"]), retrieved: z.string().optional(), effective: z.string().optional(),
    }) }),
    routerWeights: z.array(z.object({ preset: z.string(), tier: z.string(), value: z.number(), evidence: z.object({
      label: z.string(), source: z.string(), confidence: z.enum(["verified", "configured", "unpublished", "unknown"]), retrieved: z.string().optional(), effective: z.string().optional(),
    }) })),
    quota: z.object({ kind: z.literal("provider-quota"), value: z.number().optional(), evidence: z.object({
      label: z.string(), source: z.string(), confidence: z.enum(["verified", "configured", "unpublished", "unknown"]), retrieved: z.string().optional(), effective: z.string().optional(),
    }) }).optional(),
  }),
})
export const snapshot = z.object({
  revision: z.string(), activePreset: z.string(), effectivePreset: z.string(),
  statePreset: z.string().optional(), projectOverride: z.string().optional(),
  presets: z.record(z.string(), z.record(z.string(), z.string())),
  models: z.array(model), warning: z.string(), catalogError: z.string().optional(),
})
export const saveInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("preset"), preset: z.string(), revision: z.string() }),
  z.object({ kind: z.literal("model"), preset: z.string(), tier: z.enum(["fast", "medium", "heavy"]), model: z.string(), revision: z.string() }),
])
export const saveOutput = z.object({ snapshot, backup: z.string() })

// JSON Schema is the portable V2 RPC wire contract. Zod validates/narrows at
// both endpoints, but Zod schemas as RPC definitions trigger a response encoder
// failure in the installed OpenCode 2.2.5 server.
const modelWire = { type: "object", properties: {
  ref: { type: "string" }, name: { type: "string" }, cost: {}, limit: {},
  capabilities: {}, benchmark: { type: "string" },
  variants: { type: "array", items: { type: "string" } },
  economics: { type: "object", properties: {
    mode: { type: "object", properties: { kind: { enum: ["api-usd", "promotional-free", "local-compute", "unknown"] }, evidence: {} }, required: ["kind", "evidence"] },
    routerWeights: { type: "array", items: { type: "object", properties: { preset: { type: "string" }, tier: { type: "string" }, value: { type: "number" }, evidence: {} }, required: ["preset", "tier", "value", "evidence"] } },
    quota: { type: "object", properties: { kind: { const: "provider-quota" }, value: { type: "number" }, evidence: {} }, required: ["kind", "evidence"] },
  }, required: ["mode", "routerWeights"] },
}, required: ["ref", "name", "cost", "limit", "capabilities", "benchmark", "variants", "economics"], additionalProperties: false } as const
const snapshotWire = { type: "object", properties: {
  revision: { type: "string" }, activePreset: { type: "string" }, effectivePreset: { type: "string" },
  statePreset: { type: "string" }, projectOverride: { type: "string" },
  presets: { type: "object", additionalProperties: { type: "object", additionalProperties: { type: "string" } } },
  models: { type: "array", items: modelWire }, warning: { type: "string" }, catalogError: { type: "string" },
}, required: ["revision", "activePreset", "effectivePreset", "presets", "models", "warning"], additionalProperties: false } as const
const changeWire = { oneOf: [
  { type: "object", properties: { kind: { const: "preset" }, preset: { type: "string" }, revision: { type: "string" } }, required: ["kind", "preset", "revision"], additionalProperties: false },
  { type: "object", properties: { kind: { const: "model" }, preset: { type: "string" }, tier: { enum: ["fast", "medium", "heavy"] }, model: { type: "string" }, revision: { type: "string" } }, required: ["kind", "preset", "tier", "model", "revision"], additionalProperties: false },
] } as const

export const RouterConfigurator = Rpc.define({
  id: "router-configurator",
  methods: {
    inspect: { input: { type: "object", properties: {}, additionalProperties: false }, output: snapshotWire },
    preview: {
      input: changeWire,
      output: { type: "object", properties: { valid: { const: true }, changed: { type: "boolean" } }, required: ["valid", "changed"], additionalProperties: false },
    },
    save: {
      input: changeWire,
      output: { type: "object", properties: { snapshot: snapshotWire, backup: { type: "string" } }, required: ["snapshot", "backup"], additionalProperties: false },
    },
  },
  events: {},
} as const)
