# Paseo Delegate

Paseo Delegate sends a task to a saved agent profile and adds the helper's answer to the current agent's timeline. It requires Paseo `>=0.17.0-beta.1`.

The request form starts with a custom task, the entire conversation, and access to the current project workspace. Context can also be limited to the last assistant answer or a chosen number of recent user and assistant messages, optionally with concise tool summaries. The full conversation is read page by page; if the timeline cannot be read completely, the request includes an incomplete-context notice. Context-only mode uses an empty temporary directory, omits plugin-supplied MCP servers, disables discovered automatic permission features, and asks the provider not to access files or tools. Third-party ACP providers may not enforce those limits.

The selected task, exact prompt, selected context, and helper response are stored in private files under the daemon's `plugin-data/paseo-delegate` directory. The prompt and selected context are sent to the chosen provider to run the helper. A wait timeout does not stop the helper; permission requests remain actionable in Paseo. Settings control the wait timeout, optional slash-command alias, and whether completed helpers stay available by default.
