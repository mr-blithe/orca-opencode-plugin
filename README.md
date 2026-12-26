# OpenCode Metrics

Track generation speed, model usage and cost for local [OpenCode](https://github.com/anomalyco/opencode) sessions in the [Orca](https://orca.dev) desktop sidebar. This is an independent community plugin.

![Example sidebar with fictional models, generation speed and cost trends](assets/cover.png)

## Install

Use Orca Desktop 1.4.323 or later and a local OpenCode installation with the [2.6.7 session schema](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/core/src/session/sql.ts). Other database layouts may be incompatible.

In an Orca terminal, [install from GitHub](https://github.com/stablyai/orca/blob/v1.4.323/src/cli/skills/guides/orca-cli/references/plugins.md#install-update-and-remove):

```sh
"$ORCA_CLI_COMMAND" plugin install mr-blithe/orca-opencode-plugin --json
```

Review the repository, version and access listed by Orca. If you trust the code, run the approval command Orca prints. The plugin key for the GitHub installation is `mr-blithe.opencode-metrics`.

## Use the sidebar

Open **OpenCode** (gauge icon) in Orca’s right sidebar. The panel follows the most recently updated OpenCode session in the focused local workspace. Use the session menu to stay on a particular chat. Selecting **Latest** resumes automatic selection. Changing workspaces resets the selection.

The sidebar refreshes every three seconds while open. **Refresh** requests an immediate update. The [Orca workspace API](https://github.com/stablyai/orca/blob/v1.4.323/src/shared/plugins/workers/plugin-host-api-workspace-context.ts#L9-L34) identifies a workspace, so switching chat tabs within one workspace does not change a pinned session. The panel lists up to 100 unarchived root sessions matching the workspace directory. It does not display metrics from other providers. [Closing this sidebar tab](https://github.com/stablyai/orca/blob/v1.4.323/docs/reference/plugin-authoring.md#L112-L125) resets the view.

## Models used

The list above the speed cards groups calls by provider, model ID and optional `#variant`, following [OpenCode’s model statistics](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/core/src/session/stats.ts#L124-L181). Each count includes recorded attempts, including those still running or failed. The count marked **via subagents** is the part of that total made in child sessions. The list covers the entire session tree, independent of the chart range. Copied messages that predate a fork are excluded.

The list uses [the identifier on each assistant message](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/schema/src/session-message.ts#L226-L256), which may be a provider alias. When no call has a recorded model, **Selected model** shows the current session setting. In a multi-model session the history table lists the models used in each response or call. Charts and history cover the parent session only.

## Reading the charts

Choose **Responses** to compare successful turns or **Model calls** to inspect individual requests, including finished calls in the current turn. For sessions with fewer than two responses, the panel defaults to calls if they show more detail. Choose the last 10, 30 or 60 entries. This changes the charts and history table only.

Samples run from oldest to newest at equal spacing. The speed chart uses a dashed line for the overall average. Cost bars show individual amounts in USD. Hover over either chart for timestamps, speed, tokens and cost. The table lists the same values newest first. **Show all** expands it to the selected range.

## Measurements

- **Last speed** and **Current speed** use [OpenCode 2.6.7’s turn calculation](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/util/src/session-turn.ts#L55-L78). It includes reasoning tokens and excludes tool execution time. During a turn, only calls that finished streaming and reported token counts contribute.
- **Average speed** divides the total generated tokens by the total provider time for all measurable successful responses, including those outside the chart range. Failed, interrupted and unfinished responses do not affect it. Before the first successful response, **Latest call** and **Live average** track the most recent call and the combined speed of finished calls in the current response.
- **Generated tokens** includes output and reasoning tokens in successful responses and finished calls in the active response. Missing measurements appear as **N/A**.
- **Session cost** is the stored USD total including [child sessions](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/cli/src/acp/turn.ts#L512-L536). Zero is the amount OpenCode recorded. The plugin does not infer provider charges.
- **Shown** adds the direct costs of the visible range. A response cost sums its assistant calls. Subagents and other session expenses are only included in the session total. The history table shows up to four decimal places.

## Privacy and access

The [manifest](orca-plugin.json) declares `workspace:read` and a [trusted Node worker](https://github.com/stablyai/orca/blob/v1.4.323/docs/reference/plugin-authoring.md#L45-L64). The worker runs with your operating system account’s permissions. Review the source before granting access.

- The [worker](src/worker.mjs) matches the local workspace directory and skips remote workspaces. The [database reader](src/store.mjs) opens OpenCode’s SQLite database in read-only mode. It honors [XDG_DATA_HOME](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/util/src/global-roots.ts#L1-L15) and [OPENCODE_DB](https://github.com/anomalyco/opencode/blob/v2.6.7/packages/cli/src/database-path.ts#L4-L14) in the worker environment.
- The [measurement code](src/metrics.mjs) checks the length of reasoning text for OpenCode’s timing calculation. The panel receives session IDs, titles, model identifiers, status and measurements. It does not receive message bodies or reasoning text.
- The plugin makes no network requests, collects no telemetry and writes no session data. Session titles and model names can identify projects. Hide sensitive details before sharing screenshots.

## Development

This [desktop HTML panel](https://github.com/stablyai/orca/blob/v1.4.323/docs/reference/plugin-authoring.md#L127-L150) uses Orca’s [theme variables](https://github.com/stablyai/orca/blob/v1.4.323/docs/reference/plugin-theme-tokens.md#L89-L116). Tested with Orca 1.4.323, OpenCode 2.6.7 and Node.js 24 and 26 on Linux. In an Orca terminal, run the following from this folder using the [Orca plugin CLI](https://github.com/stablyai/orca/blob/v1.4.323/src/cli/skills/guides/orca-plugin-authoring/references/cli.md).

```sh
"$ORCA_CLI_COMMAND" plugin types . --json
tsc -p .
"$ORCA_CLI_COMMAND" plugin test . --json
"$ORCA_CLI_COMMAND" plugin check . --json
"$ORCA_CLI_COMMAND" plugin validate . --json
"$ORCA_CLI_COMMAND" plugin inspect . --json
"$ORCA_CLI_COMMAND" plugin install . --json
```

Review the access shown by Orca before approving installation. For an existing local installation, run `"$ORCA_CLI_COMMAND" plugin update local.opencode-metrics --json` in place of the install command.

The [turn helper](src/opencode/session-turn.mjs) adapts the provider duration calculation from [@opencode/util 2.6.7](https://registry.npmjs.org/@opencode/util/2.6.7) under its [MIT license](src/opencode/LICENSE). The [aggregator](src/metrics.mjs) groups calls and accumulates durations in one pass after checking for idle markers.

The panel includes the [Chart.js 4.6.4 UMD bundle](https://registry.npmjs.org/chart.js/4.6.4) and its [source map with embedded source files](src/vendor/chart.umd.min.js.map). The [Chart.js](src/vendor/Chart.js.LICENSE.md) and [@kurkle/color](src/vendor/color.LICENSE) MIT notices are included. [Charts and tooltips](https://www.chartjs.org/docs/latest/configuration/tooltip.html) run locally. No package installation or build step is needed at runtime.

## License

[MIT](LICENSE). Bundled third-party code retains its original license notices.
