# Model Studio for OpenCode

Compare models, change the fast, medium and heavy assignments in [OpenCode Model Router](https://github.com/marco-jardim/opencode-model-router), and preview changes before saving. Open **Router: Model studio** in the command palette or type `/router-configure`.

## Install

Requires OpenCode V2, Node.js 22+ and `opencode-model-router` (tested with 2.9.1).

```sh
git clone https://github.com/guypritchard/opencode-router-configurator.git
cd opencode-router-configurator
npm ci
```

Add the absolute path of the clone to `plugins` in `~/.config/opencode/opencode.jsonc`. Keep your other entries, including the router. For example:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "opencode-model-router",
    "/absolute/path/to/opencode-router-configurator"
  ]
}
```

On Windows use a path like `C:/plugins/opencode-router-configurator`. Run `/reload` and then `/router-configure` to open the picker. For development, run `npm test` and `npm run typecheck`.

The server looks for the router's bundled `tiers.json` under the Windows global npm directory, the working directory's `node_modules`, and the standard Bun global location. If installed elsewhere, set `OPENCODE_ROUTER_PACKAGE` to the directory containing `tiers.json` before launching the server. Model Studio writes global `~/.config/opencode/opencode-model-router.overrides.jsonc` and creates timestamped backups alongside it.

## Workflow and precedence

Each lane opens on its assigned model, even if it is several pages down the list. A missing model stays visible in red as **[UNAVAILABLE]**. Choose a replacement with the arrow keys or search, then press Enter to preview and confirm. If the catalog itself is unavailable, reopen Model Studio once it recovers.

The dashboard shows three fast/medium/heavy lanes for the **effective** preset. Left/right selects a lane; up/down browses models; `/` searches provider, ID or name; `P` chooses a **configured** preset; Enter previews an assignment and then asks for explicit save confirmation; Esc exits. `*` marks the assigned model; `>` marks the candidate. Wide terminals compare assigned and candidate side by side; narrow terminals show candidate detail and assigned summary. Cards show provider, listed variants (not an editable router variant), capabilities, context, priced input/output bars with one shared scale and cache prices when available. Prices come from the OpenCode catalog, in USD **per million tokens**, not spend predictions. Subscription models without supplied rates show **pricing unavailable**; zero rates show `$0`, not unknown. Bar `?` means missing rate, not free. **Performance/benchmark measurements are unavailable**, not inferred; model names such as "fast" are not benchmark evidence. Unknown catalog models cannot be selected, though existing assignments remain visible. The `preview` RPC validates without writing. Confirm saves; stale revisions (mtime + SHA-256) are refused and require reopening. Backups are created before atomic same-directory replacement. A lock serializes companion saves; non-cooperating writers in the final rename window cannot be fully serialized.

Router precedence in 2.9.1: bundled `tiers.json` → global overrides → nearest project `.opencode/opencode-model-router.overrides.jsonc` → persisted `~/.config/opencode/opencode-model-router.state.json` (`activePreset` selected by `/preset`). This plugin displays the effective and configured presets, and warns when project or runtime state wins. Editing the configured preset **does not clear runtime state**: use `/preset <name>` to change the effective selection. After writing overrides use the router's supported `/router-reload` command if it has not picked up the change; no private router refresh function is called. OpenCode watches its own config file, but that does not guarantee immediate router override reload.

## Cost modes and evidence (retrieved 2026-11-07)

Model Studio keeps **four independent quantities separate**. Catalog `cost` is an API USD-per-million-token rate (input, output, cache read/write), not a ChatGPT subscription charge; missing rates are **unknown**, never `$0`. An `opencode/` route is **promotional free** only if its exact ID appears on the official free-route list **and** its live catalog input/output prices are zero. `lmstudio/` means **Local compute — API charge none; hardware/electricity not estimated**. Other unverified zero or absent rates are **unknown**. Each mode carries a label, source, confidence and retrieval date in the inspect RPC output. Free availability and geographical restrictions may change.

The **provider quota weight** is a separate dimension. OpenAI's [Codex subscription pricing](https://developers.openai.com/codex/pricing) publishes estimated five-hour message ranges, Standard credit token rates, and **speed-mode** included-usage multipliers (Fast 2.5×; eligible Ultrafast 8×). It explicitly warns API token prices do not estimate included tasks and that context, complexity, tools and caching affect usage. It publishes **no fixed model-to-model subscription quota multiplier for these exact custom `openai/` alias IDs**. The UI therefore says **Provider quota weight: unpublished** for each, and does not infer that an ID ending in `-fast` actually uses the published Fast speed mode. No official quota ratio is inherited by an alias.

**Router weight N×** is the effective router preset/tier `costRatio` for the **exact** model ID; it is labeled **Configured estimate — not provider billing**, with the global override path, project override path or bundled `tiers.json` as source. The same model can have different weights in different preset/tier assignments. An unrelated alias receives none. In router 2.9.1 `src/escalate/ladder.ts` describes `costRatio` as estimated cost units for escalation and the cost ceiling; bundled Z.AI tier descriptions explicitly call these estimated token-spend multipliers, not price differences. It cannot be substituted for a provider quota weight or API price. Editing an assignment without editing `costRatio` preserves that lane's router estimate; the UI shows a candidate's weight only when already assigned to that exact lane and model.

**API relative index** compares only models with both nonzero-baseline and available API input/output rates: cost of **800,000 uncached input tokens plus 200,000 output tokens** from the first (base-context) rate tier, divided by the same workload on the displayed baseline (1×). The first available priced route by catalog order is the baseline (prefer `opencode/gpt-6-luna` when available); no baseline or incomplete/zero baseline means unavailable. Bars cover 0–4× and cap visually at 4× while retaining the numeric index. Cache and longer-context surcharges are displayed separately, not blended. Neither subscription nor router weights are plotted on these API bars. Tests exercise paid API comparison with synthetic catalog entries.

Official sources consulted on **2026-11-07**:

- [OpenAI API pricing](https://developers.openai.com/api/docs/pricing): published per-model Standard/Fast/Ultrafast API USD input/output/cache rates; **not** subscription quota multipliers or evidence that a custom alias selects the same API route.
- [Codex pricing and subscription usage](https://developers.openai.com/codex/pricing) and [Using Codex with your ChatGPT plan](https://help.openai.com/en/articles/11369540-codex-in-chatgpt): variable task usage, plan limits, credit rates and speed-mode multipliers; **no fixed per-model included-usage weight for these aliases**.
- [OpenCode Console models, prices and time-limited free routes](https://opencode.ai/v2/docs/console/models): exact route IDs and free-route restrictions; **no per-model subscription quota multiplier**.
- [OpenCode model catalog, aliases and local discovery](https://opencode.ai/v2/docs/models): catalog includes configured aliases and LM Studio inventory; names alone do not prove pricing.
- [LM Studio local API server](https://lmstudio.ai/docs/developer/core/server): inference is served locally; **no published provider-token bill or hardware/electricity estimate** for local models.

Inspect without saving: `opencode api post /api/rpc/router-configurator/inspect --data '{"input":{}}'`. The API response wraps the snapshot in `output`. Review local paths and model configuration before sharing it. Preview similarly requires `{ "input": { "kind": "model", ... } }`. For a router configuration edit, use its supported `/router-reload` command; do not restart the OpenCode service to apply plugin changes.

## Uninstall

Remove only this directory's entry from the global `plugins` array. Optionally delete this directory. Backups and router overrides are deliberately retained; remove them separately if desired. The existing `opencode-model-router` entry is unaffected.
