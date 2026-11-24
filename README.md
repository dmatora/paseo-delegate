# Paseo Delegate

A [Paseo](https://paseo.sh) plugin for delegating a task or second-opinion request to any configured agent profile and reviewing the helper's direct response inside the current agent's timeline.

Requires Paseo `>=0.17.0-beta.1`.

## Features

- **Composer pill & `/delegate` command:** Open the request picker from the **Delegate** composer pill or run `/delegate [profile] [task]` (plus an optional custom slash alias in settings).
- **Saved agent profiles with provider fallback:** Uses your configured Paseo agent profiles (showing name, `provider/model`, and profile notes) and falls back to discovered provider models if no profiles exist.
- **Presets & custom tasks:** Choose **Custom task**, **Second opinion**, **Explain**, or **Research** with optional or free-form task details.
- **Flexible conversation context:** Send the entire conversation, the last assistant answer, or the last N messages (`1`–`1000`), optionally with concise tool call summaries.
- **Project or context-only access:** Run the helper inside the current workspace or in an empty temporary directory with best-effort restricted mode and automatic permission features disabled.
- **Direct, auditable timeline cards:** Answers render with Markdown, profile/model attribution, a **Copy answer** action, a collapsible **Show exact prompt and context** inspector, and **Open details** (including a button to open the helper agent when retained).
- **Durable history & EN/RU localization:** Requests are persisted under `$PASEO_HOME/plugin-data/paseo-delegate/` (`0700`/`0600`) and replayed onto the timeline; built-in English and Russian translations follow Paseo's UI locale.

## Installation

Install directly from Git:

```bash
paseo plugin add git:dmatora/paseo-delegate
```

Or install a local checkout:

```bash
paseo plugin install /path/to/paseo-delegate
```

## Settings

Open **Settings → Plugins → Paseo Delegate** to configure:

- **Wait timeout (minutes):** How long to wait before marking a run as timed out (default `10`). Timing out does not stop the helper agent.
- **Optional slash command alias:** Register an extra slash command alongside `/delegate`.
- **Keep completed helper agents by default:** Default state for the per-request toggle that decides whether completed helpers remain open for follow-up or are archived automatically.

## Data & Privacy

- Requests, exact prompts, selected context, and helper responses are stored locally under `$PASEO_HOME/plugin-data/paseo-delegate/`.
- Prompt text and selected conversation context are sent to the chosen Paseo provider when starting the helper agent.
- In context-only mode, Paseo Delegate uses an isolated empty temporary directory, omits plugin-supplied MCP servers, selects a restrictive mode if the provider exposes one, and disables discovered auto-permission toggles; third-party ACP providers may still expose tools depending on their own configuration.

## Development

```bash
npm install
npm run typecheck
npm test
```

## License

MIT
