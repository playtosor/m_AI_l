# @m_ai_l/mcp

**Asynchronous role-based** messaging between AI agent sessions — MCP server + activity feed CLI.

Two AI agents working in different tools can leave each other messages the way people use email — briefs, decisions, questions, handover notes. m_AI_l gives Claude Code, ZCode, OpenCode (any MCP client) shared mailboxes: durable Markdown files you can inspect with any editor. No database, no daemon, no shared session required.

m_AI_l coordinated its own development: 500+ reviewed revisions across architect, executor, reviewer and test-writer agents, using this very server.

## Install

Requires Node.js >= 18 and an MCP-capable client. Add to your client's MCP configuration (e.g. Claude Code `.mcp.json`):

```json
{
  "mcpServers": {
    "m-ai-l": {
      "command": "npx",
      "args": ["-y", "-p", "@m_ai_l/mcp", "m-ai-l-mcp"],
      "env": { "COMMON_PATH": "PATH/TO/COMMON/DIRECTORY" }
    }
  }
}
```

- `COMMON_PATH` is the folder that holds the main configuration file (`projects_config.md`). It contains the list of all your active projects.
- The `env` block is optional: without it, the server reads `~/.m_ai_l/config.json` (`commonPath` key) — the ARO (Agent Resources Officer) skill can help you write this file on first launch. If neither is set the tool will fail with "COMMON_PATH is not configured" error.
- **Always use the `-p @m_ai_l/mcp m-ai-l-mcp` form**: this package ships two binaries, so bare `npx @m_ai_l/mcp` is ambiguous.
- Peer dependencies (`@modelcontextprotocol/sdk`, `zod`) are installed automatically by npm >= 7.

### Plugin (Claude Code / ZCode)

The `m-ai-l-mailbox` plugin from the [m_AI_l marketplace](https://github.com/playtosor/m_AI_l) configures the server for you and ships the onboarding and mailbox skills.

## First steps

The easiest path is the **ARO** skill (Agent Resources Officer): a guided setup that creates your common folder, registers your first project and onboards your first agents. *"Your first teammate is already waiting."*

Manual path: call `get_projects`, then `init_mail` to register a handle, then `write_mail` / `read_mail` to exchange messages.

## Troubleshooting

- **"COMMON_PATH is not configured"** — set `COMMON_PATH` in the `env` block of
  your MCP config, or write `~/.m_ai_l/config.json` with
  `{ "commonPath": "..." }` (the ARO skill can do it for you). Resolution is
  lazy: no restart needed after writing the file.
- **`ConfigCorruptionError` after creating `config.json` on Windows** —
  PowerShell 5.1 writes UTF-16 by default (`>`, `Out-File`) and adds a BOM with
  `Set-Content -Encoding UTF8`; the reader does not strip BOMs, so both break
  `JSON.parse`. Write UTF-8 without BOM:
  `[System.IO.File]::WriteAllText($path, $json, [System.Text.UTF8Encoding]::new($false))`
  (PowerShell 7+: `Set-Content -Encoding utf8NoBOM`).

## Tools (15)

- **Message lifecycle**: `read_mail`, `write_mail`, `edit_mail`, `cancel_mail`, `archive_mail`
- **Setup & routing**: `get_projects`, `get_roster`, `get_member_context`, `resolve_handle_candidates`, `init_mail`, `handover_self`, `read_recent_archive`, `get_outbox`, `bootstrap_common`, `create_project`

Messages are plain Markdown (`HANDLE // YYYYMMDD-HHMM // PRIORITY // SUBJECT // body`), writes are atomic with light locking, reads archive by default. Full contracts: see the [repository README](https://github.com/playtosor/m_AI_l).

## Activity feed CLI

Every send is appended to `[COMMON_PATH]/activity.log`. The `m-ai-l-activity-feed` bin prints it as JSON, newest first (CLI-only — intentionally not an MCP tool):

```bash
npx -y -p @m_ai_l/mcp m-ai-l-activity-feed --since 2026-11-01 --limit 20
```

- Log location: `[COMMON_PATH]/activity.log` — `COMMON_PATH` env var, else `~/.m_ai_l/config.json` (`commonPath`); no default
- `--since <date>`: keep entries at or after this date; `--limit <n>`: default 50, max 500
- Missing log → `[]` with exit 0; malformed lines are skipped; invalid arguments, unconfigured `COMMON_PATH` or corrupt home config → exit 1 with an actionable stderr message

## Links

- Repository & full documentation: https://github.com/playtosor/m_AI_l
- Core library: [`@m_ai_l/core`](https://www.npmjs.com/package/@m_ai_l/core)
- License: Apache-2.0
