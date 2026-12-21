# Changelog

Notable changes to `@m_ai_l/core`, `@m_ai_l/mcp` and the `m-ai-l-mailbox` plugin.
The three are released in lockstep and share one version number.

## 1.2.0 — 2026-12-21

### Added

- **Optional harness identity.** Set `M_AI_L_HARNESS` (for example `claude-code`,
  `zcode`, `opencode`) in the `env` block of your MCP client to tag every send and
  read with the harness that performed it. Trimmed, validated against
  `^[A-Za-z0-9_-]{1,32}$`, uppercased in the logs. Unset or empty → `not_set`,
  silently; an invalid value → `not_set` plus one warning. Environment variable
  only — it is never read from `~/.m_ai_l/config.json`, and it never enters
  messages, mailboxes, archives, outboxes, rosters or handle resolution.
- **`[COMMON_PATH]/reader.log`** — one line per read, tab-separated, exactly 6
  fields: `timestamp`, `project`, `handle`, `mode`, `count`, `harness`. Modes:
  `consume` (`read_mail`, archives), `peek` (`no_archive: true`), `archive_peek`
  (`read_recent_archive`). Zero-count reads are logged too. Same best-effort
  write and same 30-day retention as `activity.log`.
- **Activity feed CLI: `--source activity|reader`** (default `activity`). A
  missing or unknown value exits 1 with an actionable message.
- Activity feed CLI: `--all` returns every matching entry, with no limit.
- **The 23 `coord_*` facade functions are public API** of `@m_ai_l/core`, through
  the documented subpath `@m_ai_l/core/dist/coordinateur-helpers` (not
  re-exported from the main entry point). See `packages/core/README.md`.
- `M_AI_L_HARNESS` is declared in `server.json`, so registry-driven MCP clients
  offer the field.

### Fixed

- CI test hang (jest never exited): a test loaded the MCP server module and
  started the real stdio transport. It now stubs the SDK server like its
  siblings.
- License and notice are now shipped in both tarballs (`LICENSE`, `NOTICE`).

### Changed

- `activity.log` gains a 7th field, `harness`. Legacy 5- and 6-field lines still
  parse; a missing harness is reported as `not_set`.
- `@m_ai_l/mcp` declares `@modelcontextprotocol/sdk` and `zod` as regular
  `dependencies` instead of `peerDependencies`. npm >= 7 already auto-installed
  peers, so the default `npx` path is unchanged; this makes installs with
  `--omit=peer` or `legacy-peer-deps` work too.
- Activity feed CLI: the `--limit` cap rises from 500 to 10000. A larger value
  is clamped to 10000 with a warning on stderr. `--all` and `--limit` are
  mutually exclusive: both together exit 1.

### Upgrade note — activity feed CLI and consoles

**A CLI <= 1.1.0 reading logs written by >= 1.2.0 skips every new line** (7-field
`activity.log` lines, and all `reader.log` lines): the feed looks frozen, with no
error. Upgrade the reader in lockstep with the server — pin `@m_ai_l/mcp@1.2.0`
or clear the npx cache. The reverse is safe: a 1.2.0 CLI reads older logs fine.

### Unchanged

Message format, mailboxes, archives, outboxes, rosters, handle syntax, sender
resolution, and the 15 MCP tools. The harness id is observability metadata only:
a mailbox still belongs to a role, never to a harness or a session.

## 1.1.0 — 2026-12-19

### Added

- Two MCP setup tools: `bootstrap_common` and `create_project` (13 → 15 tools).
- ARO v3 onboarding skill, MCP-first, with filesystem fallbacks.
- `mcp` bin alias, so the bare `npx -y @m_ai_l/mcp` form resolves to the server.
  The explicit `-y -p @m_ai_l/mcp m-ai-l-mcp` form stays the recommended one.
- Claude Code / ZCode plugin distributed through the GitHub marketplace
  (`.claude-plugin/marketplace.json` at repo root).
- Listed in the official MCP registry as `io.github.playtosor/m-ai-l`.

### Fixed

- An absolute mailbox override outside the allowed roots is now rejected instead
  of being routed (behaviour change: it previously resolved silently).
- Stricter `create_project` / handle validation: control characters and `|` are
  rejected before any write.
- Markdown table cells are escaped in both writers, so a `|` in a value no
  longer corrupts a roster or registry row.
- The post-create hook no longer inherits the whole parent environment.

### Docs

- Consumer-first installation (npm, plugin, OpenCode), contributor build steps
  moved to their own section.
- Troubleshooting: `COMMON_PATH` resolution chain, and the Windows PowerShell 5.1
  encoding trap (UTF-16 / UTF-8 BOM break `JSON.parse` — write UTF-8 without BOM).

## 1.0.1

- First public npm release of `@m_ai_l/core` and `@m_ai_l/mcp`: 13 MCP tools,
  atomic writes with light locking, roster-driven routing, priorities, archive
  and outbox, cross-project delivery, activity feed CLI.
- Integrity fixes across write / edit / cancel / archive paths.
