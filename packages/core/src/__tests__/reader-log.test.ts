import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "reader-log-test-"));
const commonDir = fs.mkdtempSync(path.join(os.tmpdir(), "reader-log-common-"));
const rosterFile = path.join(tempDir, "roster.md");

// commonDir stands in for COMMON_ROOT: reader.log must never reach the live common.
jest.mock("../domain/constants", () => ({
  resolveProjectRoot: () => tempDir,
  resolveCommonRoot: () => commonDir,
  SENTINEL: "<!-- END -->",
  ROSTER_FILE: "roster.md",
  PROJECTS_FILE: "projects_config.md",
  MESSAGE_FORMAT: "HANDLE // YYYYMMDD-HHMM // PRIORITY // SUBJECT // Body",
  HUMAN_HANDLE: "HUMAN",
}));

jest.mock("../repositories/projects-repo", () => ({
  getProject: () => ({ name: "TEST", path: tempDir, roster: rosterFile, status: "active" }),
  getProjects: () => [{ name: "TEST", path: tempDir, roster: rosterFile, status: "active" }],
}));

import { appendReaderLog, getReaderLogPath, pruneReaderLog } from "../lib/reader-log";
import { readMail } from "../services/read-mail";
import { writeMail } from "../services/write-mail";
import { initMailbox } from "../repositories/mailbox-repo";
import { listMessages } from "../services/list-messages";
import { countMessages } from "../services/count-messages";
import { getOutboxService } from "../services/get-outbox";
import { getMemberContextService } from "../services/get-member-context";
import { resolveHandleCandidatesService } from "../services/resolve-handle-candidates";
import { adminPruneMessaging } from "../admin/prune-messaging";

const READER_LOG = getReaderLogPath();
const ACTIVITY_LOG = path.join(commonDir, "activity.log");
const HARNESS_ENV_VAR = "M_AI_L_HARNESS";
const originalHarness = process.env[HARNESS_ENV_VAR];
const MAILBOX_PATH = path.join(tempDir, "mailbox_AGENT1.md");

function clearDir(dir: string): void {
  for (const entry of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
}

function writeRoster(): void {
  fs.writeFileSync(
    rosterFile,
    "| Handle | Role | Mailbox | Status |\n" +
      "|--------|------|---------|--------|\n" +
      "| AGENT1 | Agent | mailbox_AGENT1.md | active |\n"
  );
}

function writeMailbox(...messages: string[]): void {
  fs.writeFileSync(MAILBOX_PATH, `${messages.join("\n")}\n<!-- END -->\n`);
}

function readLogLines(): string[][] {
  return fs
    .readFileSync(READER_LOG, "utf8")
    .split("\n")
    .filter(Boolean)
    .map(line => line.split("\t"));
}

const OLD_TS = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
const RECENT_TS = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString();

// packages/core/src/__tests__ -> packages/mcp/cli
const CLI = path.resolve(__dirname, "../../../mcp/cli/activity-feed.js");

function runCli(args: string[]): unknown[] {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    env: { ...process.env, COMMON_PATH: commonDir },
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout);
}

function writeRetentionPolicyFiles(): { oldLine: string; recentLine: string; junkLine: string } {
  const oldLine = `${OLD_TS}\tMAILEXPORT\tEXEC\tconsume\t1\tZCODE\n`;
  const recentLine = `${RECENT_TS}\tMAILEXPORT\tEXEC\tconsume\t2\tZCODE\n`;
  const junkLine = "not-a-timestamp\tMAILEXPORT\tEXEC\tconsume\t3\tZCODE\n";
  fs.writeFileSync(READER_LOG, oldLine + recentLine + junkLine);
  // Legacy 5-field lines in the activity log: both logs share the prune run.
  fs.writeFileSync(
    ACTIVITY_LOG,
    `${OLD_TS}\tMAILEXPORT\tEXEC\tREVIEWER\told-entry\n${RECENT_TS}\tMAILEXPORT\tEXEC\tREVIEWER\trecent-entry\n`
  );
  return { oldLine, recentLine, junkLine };
}

describe("reader-log (P6 D3/D5)", () => {
  beforeEach(() => {
    clearDir(tempDir);
    clearDir(commonDir);
    writeRoster();
  });

  afterEach(() => {
    if (originalHarness === undefined) {
      delete process.env[HARNESS_ENV_VAR];
    } else {
      process.env[HARNESS_ENV_VAR] = originalHarness;
    }
  });

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
    fs.rmSync(commonDir, { recursive: true, force: true });
  });

  it("appendReaderLog writes exactly 6 TSV fields and never an empty harness", () => {
    appendReaderLog({
      timestamp: "2026-12-19T10:00:00.000Z",
      project: "MAILEXPORT",
      handle: "exec",
      mode: "consume",
      count: 3,
      harness: "ZCODE",
    });
    appendReaderLog({
      timestamp: "2026-12-19T10:01:00.000Z",
      project: "MAILEXPORT",
      handle: "a\tb\rc",
      mode: "peek",
      count: 0,
      harness: "",
    });

    // timestamp \t project \t handle \t mode \t count \t harness; fields are
    // logged as declared (no case normalization) and flattened.
    expect(readLogLines()).toEqual([
      ["2026-12-19T10:00:00.000Z", "MAILEXPORT", "exec", "consume", "3", "ZCODE"],
      ["2026-12-19T10:01:00.000Z", "MAILEXPORT", "a b c", "peek", "0", "not_set"],
    ]);
  });

  it("readMail logs a consume line: project and handle as declared, count = messages read", () => {
    writeMailbox("A // 20260404-1010 // H // One // 1", "B // 20260404-1011 // M // Two // 2");

    const snapshot = readMail("TEST", "AGENT1");

    expect(snapshot.messages).toHaveLength(2);
    const lines = readLogLines();
    expect(lines).toEqual([[expect.any(String), "TEST", "AGENT1", "consume", "2", "not_set"]]);
    expect(new Date(lines[0][0]).toISOString()).toBe(lines[0][0]); // ISO 8601 UTC
  });

  it("readMail with noArchive logs a peek line and leaves the mailbox untouched", () => {
    writeMailbox("A // 20260404-1010 // H // One // 1");

    readMail("TEST", "AGENT1", { noArchive: true });

    expect(readLogLines()[0].slice(1, 5)).toEqual(["TEST", "AGENT1", "peek", "1"]);
    expect(fs.readFileSync(MAILBOX_PATH, "utf8")).toContain("A // 20260404-1010 // H // One // 1");
  });

  it("count is the number of messages returned (limit), not the mailbox size", () => {
    writeMailbox(
      "A // 20260404-1001 // H // First // 1",
      "B // 20260404-1002 // M // Second // 2",
      "C // 20260404-1003 // L // Third // 3"
    );

    readMail("TEST", "AGENT1", { limit: 2 });
    readMail("TEST", "AGENT1", { limit: 1, noArchive: true });

    const lines = readLogLines();
    expect(lines.map(line => line.slice(3, 5))).toEqual([
      ["consume", "2"],
      ["peek", "1"],
    ]);
  });

  it("a zero-count read is logged too", () => {
    writeMailbox();

    readMail("TEST", "AGENT1");

    expect(readLogLines()).toEqual([[expect.any(String), "TEST", "AGENT1", "consume", "0", "not_set"]]);
  });

  it("stamps the harness id resolved from M_AI_L_HARNESS", () => {
    process.env[HARNESS_ENV_VAR] = " claude-code ";
    writeMailbox();

    readMail("TEST", "AGENT1");

    expect(readLogLines()[0][5]).toBe("CLAUDE-CODE");
  });

  it("never throws when the log cannot be written (best-effort)", () => {
    // Force the log write to fail: a directory cannot be appended to as a file.
    fs.mkdirSync(READER_LOG, { recursive: true });
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});

    try {
      writeMailbox("A // 20260404-1010 // H // One // 1");

      const snapshot = readMail("TEST", "AGENT1");

      expect(snapshot.messages).toHaveLength(1);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("[reader-log]"));
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("console-style inspection services write no reader.log line", () => {
    writeMailbox("A // 20260404-1010 // H // One // 1");
    fs.writeFileSync(path.join(tempDir, "outbox_AGENT1.md"), "<!-- END -->\n");
    const mailbox = { project_handle: "TEST", handle: "AGENT1" };

    listMessages({ mailbox, source: "active", offset: 0, limit: 10 });
    countMessages({ mailbox, source: "active" });
    getOutboxService("TEST", "AGENT1");
    getMemberContextService("TEST", "AGENT1");
    resolveHandleCandidatesService("AGENT1", "TEST");

    expect(fs.existsSync(READER_LOG)).toBe(false);
  });

  it("pruneReaderLog drops entries older than retention_days, keeps unparseable lines and honours dryRun", () => {
    const { oldLine, recentLine, junkLine } = writeRetentionPolicyFiles();

    // dry_run must not mutate the log.
    pruneReaderLog(30, true);
    expect(fs.readFileSync(READER_LOG, "utf8")).toBe(oldLine + recentLine + junkLine);

    // A real run drops the stale entry; the recent and the unparseable lines stay.
    pruneReaderLog(30, false);
    expect(fs.readFileSync(READER_LOG, "utf8")).toBe(recentLine + junkLine);
  });

  it("pruneReaderLog is a no-op when reader.log is missing", () => {
    expect(() => pruneReaderLog(30, false)).not.toThrow();
    expect(fs.existsSync(READER_LOG)).toBe(false);
  });

  it("adminPruneMessaging prunes reader.log like activity.log, even for a single project_handle", () => {
    const { oldLine, recentLine, junkLine } = writeRetentionPolicyFiles();

    adminPruneMessaging({ dry_run: true, retention_days: 30, project_handle: "TEST" });
    expect(fs.readFileSync(READER_LOG, "utf8")).toBe(oldLine + recentLine + junkLine);
    expect(fs.readFileSync(ACTIVITY_LOG, "utf8")).toContain("old-entry");

    adminPruneMessaging({ dry_run: false, retention_days: 30, project_handle: "TEST" });
    expect(fs.readFileSync(READER_LOG, "utf8")).toBe(recentLine + junkLine);
    const activity = fs.readFileSync(ACTIVITY_LOG, "utf8");
    expect(activity).not.toContain("old-entry");
    expect(activity).toContain("recent-entry");
  });

  it("the CLI reader accepts what the core writers produce (writer/CLI field-count contract)", () => {
    // Writer and CLI drift is silent: a field-count mismatch makes the feed
    // look frozen while every line is skipped (the 1.2.0 version-skew trap).
    fs.writeFileSync(
      rosterFile,
      "| Handle | Role | Mailbox | Status |\n" +
        "|--------|------|---------|--------|\n" +
        "| SENDER | Sender Role | mailbox_SENDER.md | active |\n" +
        "| RECIPIENT | Recipient Role | mailbox_RECIPIENT.md | active |\n"
    );
    initMailbox(tempDir, "SENDER");
    initMailbox(tempDir, "RECIPIENT");
    process.env[HARNESS_ENV_VAR] = "zcode";

    writeMail("TEST", "SENDER", "RECIPIENT", "M", "Hello", "Body");
    readMail("TEST", "RECIPIENT");

    // activity.log: 7 fields written, 7 fields read.
    expect(runCli([])).toEqual([
      expect.objectContaining({
        project: "TEST",
        sender: "SENDER",
        recipient: "RECIPIENT",
        subject: "Hello",
        sender_project: "TEST",
        harness: "ZCODE",
      }),
    ]);
    // reader.log: 6 fields written, exactly 6 fields read.
    expect(runCli(["--source", "reader"])).toEqual([
      expect.objectContaining({ project: "TEST", handle: "RECIPIENT", mode: "consume", count: 1, harness: "ZCODE" }),
    ]);
  });
});
