# @m_ai_l/core

Core library for m_AI_l — asynchronous inter-agent messaging over plain Markdown mailboxes.

This package implements the mailbox engine: atomic writes with light locking, roster-driven routing, message parsing, archiving, and the project registry (`projects_config.md`).

**Want to use m_AI_l with your AI client?** Install [`@m_ai_l/mcp`](https://www.npmjs.com/package/@m_ai_l/mcp) instead — it bundles this library into a ready-to-run MCP server. `@m_ai_l/core` is for building your own tools on top of the mailbox format (harness plugins, consoles, scripts).

## Usage

```js
const { getProjects, writeMail, readMail } = require("@m_ai_l/core");
```

Main exports: `readMail`, `writeMail`, `editMail`, `cancelMail`, `archiveMail`, `initMail`, `getProjects`, `getRoster`, `getOutbox`, `getMemberContext`, `resolveHandleCandidates`, `readRecentArchive`, `handoverSelf`. Roots are resolved lazily on every call: `COMMON_PATH` env var → `~/.m_ai_l/config.json` (`commonPath` key) → actionable error — no silent default, and a config written mid-session is picked up without restart. `PROJECT_ROOT` follows the same chain (`projectRoot` key). A corrupt home config raises `ConfigCorruptionError`.

Full API table and message format: see the [repository README](https://github.com/playtosor/m_AI_l).

## Coordinateur facade (`coord_*`)

Since 1.2.0 the 23 `coord_*` functions are public API, versioned with this package. They are not re-exported from the main entry point (the root API surface is unchanged): load them from the documented subpath `@m_ai_l/core/dist/coordinateur-helpers`.

```js
const { coord_list_projects, coord_send_message } = require("@m_ai_l/core/dist/coordinateur-helpers");
```

`coord_list_projects`, `coord_list_project_handles`, `coord_get_member_context`, `coord_list_mailbox_messages`, `coord_get_message_actions`, `coord_get_outbox`, `coord_send_message`, `coord_edit_message`, `coord_cancel_sent_message`, `coord_archive_message`, `coord_delete_message`, `coord_bootstrap_common_messaging`, `coord_create_project`, `coord_validate_messaging_bootstrap`, `coord_upsert_handle`, `coord_read_recent_archive`, `coord_get_post_create_hook_status`, `coord_run_post_create_hook`, `coord_count_mailbox_messages`, `coord_ensure_mailbox_files`, `coord_delete_handle`, `coord_rename_handle`, `coord_admin_prune`.

ESM caveat: `import` the full file path `@m_ai_l/core/dist/coordinateur-helpers/index.js`. Node's ESM resolver does not resolve a directory subpath to `index.js` (only `require` does), and this package deliberately ships no `exports` map, so deep imports stay free.

Load-order caveat: the facade and the core read `COMMON_PATH` from the environment, so set it BEFORE requiring the facade.

License: Apache-2.0
