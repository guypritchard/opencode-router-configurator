import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { useTerminalDimensions } from "@opentui/solid"
import { createSignal, For, Show } from "solid-js"
import { RouterConfigurator, saveOutput, snapshot as snapshotSchema } from "./rpc.js"
import type { Snapshot, ModelEntry, Tier } from "./store.js"
import { tiers } from "./store.js"
import { badges, clip, compact, contextTokens, costBar, costText, layout, money, prices } from "./display.js"
import { apiBlend, apiIndex } from "./cost.js"
import { modelIssue, movePicker, openPicker, pickerChoice, pickerLabel, pickerPageStart, unavailableColor } from "./picker.js"

type DashboardRPC = {
  inspect(input: object): Promise<unknown>
  preview(input: { kind: "model"; preset: string; tier: Tier; model: string; revision: string } | { kind: "preset"; preset: string; revision: string }): Promise<unknown>
  save(input: { kind: "model"; preset: string; tier: Tier; model: string; revision: string } | { kind: "preset"; preset: string; revision: string }): Promise<unknown>
}

function PricePanel(props: { model?: ModelEntry; title: string; baseline?: ModelEntry; width: number; short?: boolean; preset: string; tier: Tier }) {
  const ctx = usePlugin()
  const price = () => prices(props.model?.cost)[0]
  const mode = () => props.model?.economics?.mode
  const weight = () => props.model?.economics?.routerWeights.find((entry) => entry.preset === props.preset && entry.tier === props.tier)
  const relative = () => props.model && apiIndex(props.model, props.baseline)
  const barWidth = () => Math.max(4, Math.min(16, props.width - 24))
  const bar = () => relative() === undefined ? "" : costBar(Math.min(relative()!, 4), 4, barWidth())
  const inside = () => Math.max(8, props.width - 4)
  return <box flexDirection="column" flexGrow={1} paddingLeft={1} paddingRight={1} borderStyle="single" borderColor={ctx.theme.text.base}>
    <text fg={props.title.startsWith("CANDIDATE") ? "#62d6bd" : ctx.theme.text.base}>{clip(`${props.title}  [${mode()?.kind ?? "unknown"}]`, inside())}</text>
    <Show when={!props.short}><text>{clip(props.model?.name ?? "Model not in catalog", inside())}</text></Show>
    <text>{clip(props.model?.ref ?? "Metadata unavailable", inside())}</text>
    <Show when={!props.short}><text>{clip(`Variants: ${props.model?.variants.length ? props.model.variants.join(", ") : "default / not listed"} | Context ${compact(contextTokens(props.model?.limit))} | ${badges(props.model?.capabilities)}`, inside())}</text></Show>
    <text>{clip(mode()?.evidence.label ?? "Billing unavailable", inside())}</text>
    <Show when={mode()?.kind === "api-usd"}>
      <text>{clip(`API USD/1M  IN ${money(price()?.input)}  OUT ${money(price()?.output)}`, inside())}</text>
      <text>{clip(`Cache read ${money(price()?.read)} | write ${money(price()?.write)}`, inside())}</text>
      <Show when={!props.short}><text>{clip(costText(props.model?.cost), inside())}</text></Show>
      <text>{clip(relative() === undefined ? "API index: unavailable (choose priced baseline)" : `API index ${relative()!.toFixed(2)}× ${bar()} vs ${props.baseline?.ref}`, inside())}</text>
    </Show>
    <Show when={props.model?.economics?.quota}><text>{clip(props.model?.economics?.quota?.value === undefined ? "Provider quota weight: unpublished" : `Provider quota weight: ${props.model.economics.quota.value}×`, inside())}</text></Show>
    <Show when={weight()}><text>{clip(`Router weight ${weight()?.value}× (${props.preset}/${props.tier})`, inside())}</text><text>{clip("Configured estimate — not provider billing", inside())}</text></Show>
    <Show when={!props.short}><text>{clip(`Source: ${mode()?.evidence.source ?? "none"} | ${mode()?.evidence.confidence ?? "unknown"} | retrieved ${mode()?.evidence.retrieved ?? "unknown"}`, inside())}</text>
      <Show when={weight()}><text>{clip(`Router source: ${weight()?.evidence.source}`, inside())}</text></Show>
      <Show when={props.model?.economics?.quota}><text>{clip(`Quota source: ${props.model?.economics?.quota?.evidence.source}`, inside())}</text></Show>
      <text>{clip("Performance: unavailable; no benchmark source", inside())}</text></Show>
  </box>
}

function Dashboard(props: { initial: Snapshot; rpc: DashboardRPC }) {
  const ctx = usePlugin()
  const dimensions = useTerminalDimensions()
  const [snapshot, setSnapshot] = createSignal(props.initial)
  const [tierIndex, setTierIndex] = createSignal(0)
  const [message, setMessage] = createSignal("Select a lane, browse candidates, preview before saving.")
  const mode = () => layout(dimensions().width)
  const preset = () => snapshot().effectivePreset
  const tier = () => tiers[tierIndex()]!
  const currentRef = () => snapshot().presets[preset()]?.[tier()]
  const current = () => snapshot().models.find((model) => model.ref === currentRef())
  const [picker, setPicker] = createSignal(openPicker(snapshot().models, currentRef(), "", snapshot().catalogError))
  const query = () => picker().query
  const index = () => picker().index
  const filtered = () => picker().options
  const candidate = () => pickerChoice(picker())
  const laneIssue = (lane: Tier) => modelIssue(snapshot().presets[preset()]?.[lane], snapshot().models, snapshot().catalogError)
  const resetPicker = (search = "") => setPicker(openPicker(snapshot().models, currentRef(), search, snapshot().catalogError))
  function changeLane(delta: number) {
    setTierIndex((tierIndex() + delta + tiers.length) % tiers.length)
    resetPicker()
  }
  const short = () => mode() !== "wide" && dimensions().height < 30
  const pageSize = () => short() ? 2 : dimensions().height < 34 ? 5 : 9
  const start = () => pickerPageStart(picker(), pageSize())
  const baseline = () => snapshot().models.find((model) => model.ref === "opencode/gpt-6-luna" && apiBlend(model) !== undefined)
    ?? snapshot().models.find((model) => apiBlend(model) !== undefined)
  const panelWidth = () => mode() === "wide" ? Math.max(20, Math.floor((dimensions().width - 39) / 2)) : Math.max(14, Math.min(dimensions().width - 5, 70))

  async function search() {
    const result = await ctx.ui.dialog.prompt({ title: "Search provider, ID or name", placeholder: "e.g. opencode / gpt / free", value: query() })
    if (result === undefined) return
    resetPicker(result)
  }

  async function costHelp() {
    const choice = candidate()
    const info = choice?.economics
    const assigned = info?.routerWeights.find((weight) => weight.preset === preset() && weight.tier === tier())
    await ctx.ui.dialog.alert({ title: "Cost evidence / independent measures", message: [
      `${choice?.ref ?? "No candidate selected"} — ${info?.mode.kind ?? "unknown"}`,
      `${info?.mode.evidence.label ?? "No catalog data"}\nSource: ${info?.mode.evidence.source ?? "none"}\nConfidence: ${info?.mode.evidence.confidence ?? "unknown"}; retrieved: ${info?.mode.evidence.retrieved ?? "unknown"}`,
      info?.quota ? `${info.quota.evidence.label}\nSource: ${info.quota.evidence.source}; retrieved: ${info.quota.evidence.retrieved ?? "unknown"}` : "Provider quota multiplier: not supplied for this route",
      assigned ? `Router weight ${assigned.value}× (${assigned.preset}/${assigned.tier})\n${assigned.evidence.label}\nSource: ${assigned.evidence.source}` : "Router weight: not configured for this exact candidate and lane",
      `API index: ${baseline()?.ref ?? "no priced baseline"} = 1×; workload 800k uncached input + 200k output; base context tier only. No API index for subscription, promotional or local routes.`,
    ].join("\n\n") })
  }

  async function changePreset() {
    const name = await ctx.ui.dialog.select({ title: "Configured active preset", current: snapshot().activePreset,
      options: Object.keys(snapshot().presets).map((value) => ({ title: value, value, description: value === preset() ? "Effective now" : undefined })) })
    if (!name || name === snapshot().activePreset) return
    await commit({ kind: "preset", preset: name, revision: snapshot().revision }, `Configured preset: ${snapshot().activePreset} -> ${name}`)
  }

  async function commit(change: Parameters<DashboardRPC["preview"]>[0], description: string) {
    try {
      const result = await props.rpc.preview(change)
      const changed = typeof result === "object" && result !== null && "changed" in result && result.changed === true
      if (!changed) { setMessage("Preview: no changes needed."); return }
      if (!await ctx.ui.dialog.confirm({ title: "Preview only - save?", message: `${description}\n${change.kind === "model" ? costText(candidate()?.cost) : ""}\n${snapshot().warning}\nNo files changed by preview. Save creates a backup.`, label: { confirm: "Save", cancel: "Keep" } })) {
        setMessage("Preview cancelled; no changes saved.")
        return
      }
      const saved = saveOutput.parse(await props.rpc.save(change))
      setSnapshot(saved.snapshot)
      resetPicker()
      setMessage(`Saved; backup: ${saved.backup}. Use /router-reload if needed.`)
    } catch (error) {
      setMessage(`Not saved: ${error instanceof Error ? error.message : String(error)}. Reopen if revision is stale.`)
    }
  }

  ctx.keymap.layer(() => ({
    priority: 20,
    commands: [
      { id: "router-configurator.lane.next", bind: "right", run: () => changeLane(1) },
      { id: "router-configurator.lane.previous", bind: "left", run: () => changeLane(-1) },
      { id: "router-configurator.model.next", bind: "down", run: () => { setPicker(movePicker(picker(), 1)) } },
      { id: "router-configurator.model.previous", bind: "up", run: () => { setPicker(movePicker(picker(), -1)) } },
      { id: "router-configurator.search", bind: "/", run: search },
      { id: "router-configurator.cost-help", bind: "?", run: costHelp },
      { id: "router-configurator.preset", bind: "p", run: changePreset },
      { id: "router-configurator.apply", bind: "enter", run: () => {
        const choice = candidate()
        if (!choice) { setMessage(picker().options[index()]?.issue ?? "No candidate selected; search for an available model."); return }
        if (choice.ref === currentRef()) { setMessage("Already assigned; no changes needed."); return }
        return commit({ kind: "model", preset: preset(), tier: tier(), model: choice.ref, revision: snapshot().revision }, `${preset()} / ${tier()}: ${currentRef() ?? "unassigned"} -> ${choice.ref}`)
      } },
      { id: "router-configurator.close", bind: "escape", run: () => ctx.ui.router.navigate({ type: "home" }) },
    ],
  }))

  return <box flexDirection="column" paddingLeft={1} paddingRight={1}>
    <text fg="#62d6bd">{clip(`ROUTER / MODEL STUDIO     effective: ${preset()}     configured: ${snapshot().activePreset}`, dimensions().width - 3)}</text>
    <text>{clip("LEFT/RIGHT lane  UP/DOWN browse  / search  ? cost sources  P preset  ENTER preview  ESC exit", dimensions().width - 3)}</text>
    <Show when={!short()}><text>{clip(snapshot().warning, dimensions().width - 3)}</text></Show>
    <box flexDirection={mode() === "wide" ? "row" : "column"} marginTop={1}>
      <For each={tiers}>{(lane, number) => <box flexDirection="column" borderStyle={short() ? undefined : "single"} borderColor={ctx.theme.text.base} paddingLeft={1} paddingRight={1} flexGrow={1}>
        <text fg={laneIssue(lane) ? unavailableColor : tierIndex() === number() ? "#62d6bd" : ctx.theme.text.base}>{clip(`${tierIndex() === number() ? ">" : " "} ${lane.toUpperCase()}${laneIssue(lane) ? " [UNAVAILABLE]" : ""}${short() ? `  ${snapshot().presets[preset()]?.[lane] ?? "unassigned"}` : tierIndex() === number() ? " [ACTIVE]" : ""}`, short() ? dimensions().width - 8 : mode() === "wide" ? Math.floor((dimensions().width - 10) / 3) : dimensions().width - 8)}</text>
        <Show when={!short()}><text fg={laneIssue(lane) ? unavailableColor : ctx.theme.text.base}>{clip(snapshot().presets[preset()]?.[lane] ?? "unassigned", mode() === "wide" ? Math.floor((dimensions().width - 10) / 3) : dimensions().width - 9)}</text></Show>
      </box>}</For>
    </box>
    <Show when={laneIssue(tier())}><text fg={unavailableColor}>{laneIssue(tier())}</text></Show>
    <box flexDirection={mode() === "wide" ? "row" : "column"} marginTop={1}>
      <box flexDirection="column" width={mode() === "wide" ? 32 : undefined} paddingLeft={1} paddingRight={1} borderStyle="single" borderColor={ctx.theme.text.base}>
        <text>{clip(`BROWSE  ${filtered().length} matches  ${index() + 1}/${filtered().length}`, mode() === "wide" ? 29 : dimensions().width - 7)}</text>
        <Show when={!short()}><text>{clip(`Query: ${query() || "all models"}`, mode() === "wide" ? 29 : dimensions().width - 7)}</text></Show>
        <For each={filtered().slice(start(), start() + pageSize())}>{(model, offset) => <text fg={model.issue ? unavailableColor : start() + offset() === index() ? "#62d6bd" : ctx.theme.text.base}>
          {clip(`${start() + offset() === index() ? ">" : " "} ${model.ref === currentRef() ? "*" : " "} ${pickerLabel(model)}`, mode() === "wide" ? 28 : dimensions().width - 8)}
        </text>}</For>
        <Show when={!filtered().length}><text>No matches; press / to search again.</text></Show>
        <text>* assigned   &gt; selected</text>
      </box>
      <box flexDirection={mode() === "wide" ? "row" : "column"} flexGrow={1}>
        <Show when={mode() === "wide"}>
          <PricePanel title="CURRENT / assigned" model={current()} width={panelWidth()} baseline={baseline()} preset={preset()} tier={tier()} />
        </Show>
        <Show when={mode() !== "wide"}>
          <PricePanel title="CANDIDATE / selected" model={candidate()} width={panelWidth()} baseline={baseline()} preset={preset()} tier={tier()} short={short()} />
        </Show>
        <Show when={mode() === "wide"}>
          <PricePanel title="CANDIDATE / selected" model={candidate()} width={panelWidth()} baseline={baseline()} preset={preset()} tier={tier()} />
        </Show>
        <Show when={mode() !== "wide"}>
          <text fg={laneIssue(tier()) ? unavailableColor : ctx.theme.text.base}>{clip(`Assigned: ${currentRef() ?? "none"} [${current()?.economics?.mode.kind ?? "unknown"}] ${current()?.economics?.routerWeights.find((weight) => weight.preset === preset() && weight.tier === tier())?.value ?? "?"}× router estimate`, dimensions().width - 5)}</text>
        </Show>
      </box>
    </box>
    <Show when={!short()}><text>{clip(`API index baseline: ${baseline()?.ref ?? "none"} = 1×; 800k uncached input + 200k output, base tier; bars 0..4× capped. No subscription/router mixing.`, dimensions().width - 3)}</text></Show>
    <text>{clip(`Status: ${message()}`, dimensions().width - 3)}</text>
  </box>
}

export default Plugin.define({
  id: "router-configurator.tui",
  setup(context) {
    const rpc = context.client.rpc(RouterConfigurator)
    const unregister = context.ui.router.register({ name: "dashboard", render: ({ data }) => <Dashboard initial={snapshotSchema.parse(data?.snapshot)} rpc={rpc} /> })
    context.keymap.layer(() => ({ mode: "global", commands: [{
      id: "router-configurator.configure", title: "Router: Model studio", group: "Router", palette: true,
      slash: { name: "router-configure" }, run: async () => {
        try {
          const snapshot = snapshotSchema.parse(await rpc.inspect({}))
          context.ui.router.navigate({ type: "plugin", name: "dashboard", data: { snapshot } })
        } catch (error) {
          await context.ui.dialog.alert({ title: "Router configuration failed", message: error instanceof Error ? error.message : String(error) })
        }
      },
    }] }))
    return unregister
  },
})
