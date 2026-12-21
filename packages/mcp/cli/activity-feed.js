#!/usr/bin/env node
"use strict";

// Activity feed CLI reader — prints a COMMON_ROOT log as JSON: activity.log by
// default, reader.log with `--source reader`.
//
// CLI-only (D3/D14): this is NOT an MCP tool and must never be exposed as one.
// The console spawns it to render a live activity feed. Lenient by design
// (D12): malformed lines are skipped, a missing log yields [] and exit 0.

const fs = require("fs");
const os = require("os");
const path = require("path");

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 10000;
// Mirrors core `lib/harness.ts` (HARNESS_NOT_SET). Kept inline so the CLI
// stays standalone (no runtime dependency on the @m_ai_l/core build).
const HARNESS_NOT_SET = "not_set";
// The selectable logs, by --source value. activity is the default (backward
// compatible with every pre-1.2.0 invocation).
const LOG_FILES = { activity: "activity.log", reader: "reader.log" };
// activity.log lines carry 5 (legacy), 6 or 7 (current) fields: timestamp,
// project, sender, recipient, subject, the optional sender_project and the
// optional harness. Any other count is foreign data and is skipped (D12).
const ACTIVITY_MIN_FIELD_COUNT = 5;
const ACTIVITY_MAX_FIELD_COUNT = 7;
// reader.log lines carry EXACTLY 6 fields: timestamp, project, handle, mode,
// count, harness (A3).
const READER_FIELD_COUNT = 6;

// Mirrors core `domain/constants.ts` (resolveCommonRoot): COMMON_PATH env
// wins, otherwise ~/.m_ai_l/config.json (commonPath key), otherwise an
// actionable error (no silent fallback). Kept inline so the CLI stays
// standalone (no runtime dependency on the @m_ai_l/core build).
function readHomeConfig() {
  // Same semantics as core's os.homedir()-based path (D5 parity).
  const home = os.homedir();
  if (!home) return {};
  const configPath = path.join(home, ".m_ai_l", "config.json");
  if (!fs.existsSync(configPath)) return {};

  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch (error) {
    throw new Error(`Corrupt home config at ${configPath}: ${error.message}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Corrupt home config at ${configPath}: Home config must be a JSON object`);
  }
  if (parsed.commonPath !== undefined && typeof parsed.commonPath !== "string") {
    throw new Error(`Corrupt home config at ${configPath}: commonPath must be a string`);
  }
  return parsed;
}

function resolveCommonRoot() {
  const envValue = process.env.COMMON_PATH && process.env.COMMON_PATH.trim();
  if (envValue && envValue.length > 0) return envValue;
  const homeConfig = readHomeConfig();
  const homeValue = homeConfig.commonPath && homeConfig.commonPath.trim();
  if (homeValue && homeValue.length > 0) return homeValue;
  throw new Error(
    "COMMON_PATH is not configured. Set the COMMON_PATH environment variable in your MCP client config, or run the ARO skill once to register your common folder."
  );
}

function parseArgs(argv) {
  const args = argv.slice(2);
  let since = null;
  let limit = DEFAULT_LIMIT;
  let source = "activity";
  let all = false;
  let limitGiven = false;
  let clampedFrom = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--since" && args[i + 1] !== undefined) {
      since = args[++i];
    } else if (args[i] === "--limit" && args[i + 1] !== undefined) {
      const parsed = Number.parseInt(args[++i], 10);
      if (Number.isNaN(parsed) || parsed < 0) {
        throw new Error(`Invalid --limit value: ${args[i]}`);
      }
      limitGiven = true;
      if (parsed > MAX_LIMIT) {
        clampedFrom = parsed;
        limit = MAX_LIMIT;
      } else {
        limit = parsed;
      }
    } else if (args[i] === "--all") {
      all = true;
    } else if (args[i] === "--source") {
      // A5: a missing or unknown value is an error, not a silent fallback to
      // the default log — an empty feed from the wrong log is undetectable.
      source = args[++i];
      if (!Object.hasOwn(LOG_FILES, source)) {
        const expected = Object.keys(LOG_FILES).join(" or ");
        throw new Error(
          `Invalid --source value: ${source === undefined ? "(missing)" : source} (expected ${expected})`
        );
      }
    }
  }

  if (since !== null && Number.isNaN(new Date(since).getTime())) {
    throw new Error(`Invalid --since value: ${since}`);
  }
  if (all && limitGiven) {
    throw new Error("--all and --limit are mutually exclusive");
  }
  // Warned only once the arguments are valid, so stdout stays pure JSON and
  // an invalid call prints its error alone.
  if (clampedFrom !== null) {
    console.error(
      `[activity-feed] Warning: --limit ${clampedFrom} clamped to MAX_LIMIT=${MAX_LIMIT}. Use --all for the full log.`
    );
  }

  return { since, limit, source, all };
}

// Legacy 5-field lines carry no sender_project. Derive it deterministically:
// cross-project senders are qualified as "PROJECT/HANDLE", so the prefix is the
// origin project; a bare handle is an intra-project send (sender project ==
// recipient project, i.e. the `project` field).
function deriveSenderProject(sender, project) {
  const idx = sender.indexOf("/");
  return idx > 0 ? sender.substring(0, idx) : project;
}

// activity.log: timestamp \t project \t sender \t recipient \t subject \t
// sender_project \t harness.
function toActivityEntry([timestamp, project, sender, recipient, subject, senderProject, harness]) {
  return {
    timestamp,
    project,
    sender,
    recipient,
    subject,
    // A missing OR empty 6th field falls back to the derived origin (robust
    // to truncated or hand-edited lines).
    sender_project: senderProject ? senderProject : deriveSenderProject(sender, project),
    // Legacy 5/6-field lines and an empty 7th field carry no harness.
    harness: harness ? harness : HARNESS_NOT_SET,
  };
}

// reader.log: timestamp \t project \t handle \t mode \t count \t harness.
function toReaderEntry([timestamp, project, handle, mode, count, harness]) {
  return {
    timestamp,
    project,
    handle,
    mode,
    // Lenient: a non-numeric count (hand-edited line) is exposed as null.
    count: Number.parseInt(count, 10),
    harness: harness ? harness : HARNESS_NOT_SET,
  };
}

function readFeed({ since, limit, source, all }) {
  const logPath = path.join(resolveCommonRoot(), LOG_FILES[source]);
  if (!fs.existsSync(logPath)) {
    return [];
  }

  const isReader = source === "reader";
  const sinceTime = since === null ? null : new Date(since).getTime();
  const lines = fs.readFileSync(logPath, "utf8").split("\n").filter(Boolean);
  const entries = [];

  for (const line of lines) {
    const parts = line.split("\t");
    // A3: activity accepts 5..7 fields, reader EXACTLY 6.
    const fieldCountOk = isReader
      ? parts.length === READER_FIELD_COUNT
      : parts.length >= ACTIVITY_MIN_FIELD_COUNT && parts.length <= ACTIVITY_MAX_FIELD_COUNT;
    if (!fieldCountOk) {
      continue; // D12: malformed field count — skip
    }

    const entryTime = new Date(parts[0]).getTime();
    if (Number.isNaN(entryTime)) {
      continue; // D12: unparseable timestamp — skip
    }

    if (sinceTime !== null && entryTime < sinceTime) {
      continue;
    }

    entries.push(isReader ? toReaderEntry(parts) : toActivityEntry(parts));
  }

  // D13: newest-first. The writer appends chronologically, so reverse() gives
  // descending order without a re-sort.
  entries.reverse();
  // --all: every matching entry, no slice.
  return all ? entries : entries.slice(0, limit);
}

function main() {
  const { since, limit, source, all } = parseArgs(process.argv);
  const feed = readFeed({ since, limit, source, all });
  process.stdout.write(`${JSON.stringify(feed, null, 2)}\n`);
}

try {
  main();
  process.exitCode = 0;
} catch (error) {
  console.error(`[activity-feed] Error: ${error.message}`);
  process.exitCode = 1;
}
