import fs from "fs";
import path from "path";

import { writeFileAtomic } from "./fs-atomic";
import { resolveCommonRoot } from "../domain/constants";
import { HARNESS_NOT_SET } from "./harness";

/** read_mail default (archives) = consume; no_archive = peek; readRecentArchiveService = archive_peek. */
export type ReaderLogMode = "consume" | "peek" | "archive_peek";

export interface ReaderLogEntry {
  timestamp: string;
  /** Mailbox host project, as declared by the caller. */
  project: string;
  /** Mailbox owner, as declared by the caller (no case normalization). */
  handle: string;
  mode: ReaderLogMode;
  /** Number of messages returned. */
  count: number;
  /** Harness id (P6 D3). Absent or empty is written as `not_set`. */
  harness?: string;
}

const READER_LOG_FILE = "reader.log";

// Tab-separated format: same contract as activity-log.ts — a tab, CR or LF
// inside a field would split the entry into extra fields / physical lines.
const FIELD_SEPARATOR_PATTERN = /[\t\r\n]/g;

function flattenField(value: string): string {
  return value.replace(FIELD_SEPARATOR_PATTERN, " ");
}

/**
 * Absolute path of the read log, kept under COMMON_ROOT next to activity.log.
 */
export function getReaderLogPath(): string {
  return path.join(resolveCommonRoot(), READER_LOG_FILE);
}

/**
 * Append a single read event to the read log (`COMMON_ROOT/reader.log`).
 * One line per event, tab-separated, EXACTLY 6 fields:
 * timestamp \t project \t handle \t mode \t count \t harness.
 *
 * Only readMail (consume / peek) and readRecentArchiveService (archive_peek)
 * call it. Zero-count reads are logged too. Tabs/CR/LF are flattened in every
 * field, and the harness is never written empty (A4).
 *
 * Best-effort: any failure is swallowed and reported as a warning — the
 * caller's read must never fail because the log could not be written.
 *
 * Concurrency: the line lands through a single `O_APPEND` write, so each
 * entry is committed atomically at end-of-file and concurrent writers cannot
 * interleave or lose lines.
 */
export function appendReaderLog(entry: ReaderLogEntry): void {
  const line =
    [
      flattenField(entry.timestamp),
      flattenField(entry.project),
      flattenField(entry.handle),
      flattenField(entry.mode),
      String(entry.count),
      flattenField(entry.harness ?? "") || HARNESS_NOT_SET,
    ].join("\t") + "\n";

  try {
    // The path is resolved INSIDE the try: resolveCommonRoot throws when
    // COMMON_PATH is unconfigured, and that must stay a warning, not a throw.
    fs.appendFileSync(getReaderLogPath(), line, "utf-8");
  } catch (error) {
    console.warn(`[reader-log] Failed to append: ${error}`);
  }
}

/**
 * Drop read-log entries older than `retentionDays` — mirrors
 * pruneActivityLog (D5): same retention window as the mailbox prune,
 * best-effort (failures are warned, never thrown), `dryRun` leaves the log
 * untouched, and a line whose leading timestamp cannot be parsed is KEPT — a
 * foreign or partial line is never silently destroyed by retention.
 */
export function pruneReaderLog(retentionDays: number, dryRun: boolean): void {
  if (dryRun) {
    return;
  }

  try {
    // The path is resolved INSIDE the try: resolveCommonRoot throws when
    // COMMON_PATH is unconfigured, and that must stay a warning, not a throw.
    const logPath = getReaderLogPath();
    if (!fs.existsSync(logPath)) {
      return;
    }

    const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    const lines = fs.readFileSync(logPath, "utf8").split("\n").filter(Boolean);
    const kept = lines.filter(line => {
      const timestamp = new Date(line.split("\t")[0]).getTime();
      return Number.isNaN(timestamp) || timestamp >= cutoff;
    });

    if (kept.length === lines.length) {
      return;
    }

    writeFileAtomic(logPath, kept.length > 0 ? `${kept.join("\n")}\n` : "");
  } catch (error) {
    console.warn(`[reader-log] Failed to prune: ${error}`);
  }
}
