import { Plugin } from "@opencode/plugin"
import { readFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { RouterConfigurator, saveInput, snapshot as snapshotSchema } from "./rpc.js"
import { inspect, normalizeModels, overridesPath, preview, save, type ModelEntry } from "./store.js"

function bundledPath(): string {
  const candidates = [
    process.env.OPENCODE_ROUTER_PACKAGE && join(process.env.OPENCODE_ROUTER_PACKAGE, "tiers.json"),
    join(process.env.APPDATA ?? "", "npm", "node_modules", "opencode-model-router", "tiers.json"),
    join(process.env.HOME ?? "", ".bun", "install", "global", "node_modules", "opencode-model-router", "tiers.json"),
    join(process.cwd(), "node_modules", "opencode-model-router", "tiers.json"),
  ]
  const path = candidates.find((candidate) => candidate && existsSync(candidate))
  if (!path) throw new Error("Cannot find opencode-model-router/tiers.json; set OPENCODE_ROUTER_PACKAGE to the installed router package directory")
  return path
}

export default Plugin.define({
  id: "router-configurator",
  async setup(ctx) {
    const bundled = await readFile(bundledPath(), "utf8")
    const directory = ctx.location.directory
    const view = async () => {
      let models: ModelEntry[] = []
      let catalogError: string | undefined
      try {
        const catalog = await ctx.model.list()
        models = normalizeModels(Object.values(catalog).flatMap((value) => Array.isArray(value) ? value : []))
      } catch (error) {
        catalogError = `Model catalog unavailable: ${error instanceof Error ? error.message : String(error)}`
      }
      const snapshot = await inspect(overridesPath, bundled, models, directory)
      return catalogError ? { ...snapshot, catalogError } : snapshot
    }
    await ctx.rpc.register(RouterConfigurator, {
      inspect: async () => snapshotSchema.parse(await view()),
      preview: async (input) => {
        const before = await view()
        const { revision, ...change } = saveInput.parse(input)
        return preview(overridesPath, revision, change, before.presets, before.models)
      },
      save: async (input) => {
        // Always validate against fresh server state, not a client-supplied catalog/preset list.
        const before = await view()
        const { revision, ...change } = saveInput.parse(input)
        const written = await save(overridesPath, revision, change, before.presets, before.models)
        return { snapshot: await view(), backup: written.backup }
      },
    })
  },
})
