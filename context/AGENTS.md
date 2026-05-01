# OpenEvidence Codex Notes

## Project Shape

This workspace currently contains project documents and a repo-local Codex configuration.

## ExecPlans

Use an ExecPlan for complex features, significant refactors, multi-hour investigations, or whenever the user explicitly asks for an ExecPlan, `execplan`, `PLANS.md`, or to "do the plan."

- Treat `PLANS.md` at the repository root as the source of truth for how to author, update, and execute ExecPlans.
- Create task-specific ExecPlans under `.codex/plans/` with short, hyphenated filenames, and keep each one as a self-contained living document.
- When the user explicitly mentions `execplan`, use the repo-local skill in `.codex/skills/execplan`.
- If a task depends on broader audit context, read `masterplan.md` and copy the relevant context into the ExecPlan so the plan remains restartable from the file alone.
- If a task is part of the audit program phases that require user review, encode those approval gates inside the ExecPlan milestones and progress log instead of relying on chat memory.

## Chrome DevTools MCP

Chrome DevTools MCP is configured for trusted Codex sessions in `.codex/config.toml` as `chrome-devtools`.

After changing `.codex/config.toml`, trust this project in Codex if prompted and restart or reload Codex so project-scoped MCP servers are discovered.

Validate the repo-scoped MCP registration with the user-local Codex CLI workaround below, not bare `codex`, because the WindowsApps packaged command can return `Access is denied`.

Use it when a task needs live-browser inspection, screenshots, console logs, network requests, DOM snapshots, form interaction, or performance traces. Good prompts include:

- `Open http://localhost:3000 and report console errors.`
- `Take a screenshot of the current page and describe layout issues.`
- `Run a performance trace for http://localhost:3000 and summarize the largest bottlenecks.`

The server is launched through the user-local Node.js install at `C:\Users\rollc\AppData\Local\CodexTools\node-v24.14.0-win-x64`. Chrome DevTools MCP is installed there as the npm package `chrome-devtools-mcp@0.21.0`, and `.codex/config.toml` calls the package's Node entrypoint directly.

This direct-entrypoint setup avoids a Windows npm shim failure observed in this environment where the downloaded `.cmd` wrapper returned `Access is denied`. To update the package later, run `C:\Users\rollc\AppData\Local\CodexTools\node-v24.14.0-win-x64\npm.cmd install -g chrome-devtools-mcp@latest`, then restart or reload Codex.

Local prerequisites are Node.js 20.19 or newer, npm, and current stable Google Chrome or Chrome for Testing. This workspace currently has Node.js `v24.14.0`, npm/npx `11.9.0`, Chrome at `C:\Program Files\Google\Chrome\Application\chrome.exe`, and Chrome DevTools MCP `0.21.0`.

The repo config starts Chrome DevTools MCP with:

- `--executablePath` so Chrome is launched from the known local stable Chrome path.
- `--isolated` so browser state uses a temporary profile.
- `--no-usage-statistics` so Chrome DevTools MCP telemetry is disabled.
- `--no-performance-crux` so performance traces do not send page URLs to the CrUX API.

Do not use this MCP against pages containing credentials, patient data, private medical records, or other sensitive data unless the user explicitly asks and understands that browser content is exposed to the MCP client.

## Codex CLI On Windows

In this Windows Codex Desktop environment, the bare `codex` command resolves to the packaged WindowsApps binary at a path like `C:\Program Files\WindowsApps\OpenAI.Codex_...\app\resources\codex.exe`. That path may fail with `Access is denied` when invoked from PowerShell or `cmd`, including commands such as `codex mcp list`.

Use the user-local copied CLI binary instead:

`C:\Users\rollc\AppData\Local\CodexTools\codex-cli\codex-windows-sandbox.exe`

Recommended MCP validation commands:

```powershell
& "C:\Users\rollc\AppData\Local\CodexTools\codex-cli\codex-windows-sandbox.exe" mcp list
& "C:\Users\rollc\AppData\Local\CodexTools\codex-cli\codex-windows-sandbox.exe" mcp get chrome-devtools
```

Expected result: `chrome-devtools` should appear as `enabled` with `transport: stdio`.

If the user-local copied CLI is missing, recreate it by copying the packaged extensionless `codex` file out of the Codex Desktop resources folder into `C:\Users\rollc\AppData\Local\CodexTools\codex-cli\codex-windows-sandbox.exe`. In the current install, the working source was `C:\Program Files\WindowsApps\OpenAI.Codex_26.415.4716.0_x64__2p2nqsd0c76g0\app\resources\codex`. The packaged `codex.exe` is the sandbox helper and is the one that commonly fails from `WindowsApps`.

Do not treat `Access is denied` from bare `codex` as evidence that MCP is misconfigured. First retry with the user-local copied CLI path above.
