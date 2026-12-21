import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "activity-feed-test-"));
const logPath = path.join(tempDir, "activity.log");
const readerLogPath = path.join(tempDir, "reader.log");

// packages/core/src/__tests__ -> packages/mcp/cli
const CLI = path.resolve(__dirname, "../../../mcp/cli/activity-feed.js");

function runCli(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    env: { ...process.env, COMMON_PATH: tempDir },
    encoding: "utf8",
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("activity-feed CLI reader", () => {
  beforeEach(() => {
    fs.rmSync(logPath, { force: true });
    fs.rmSync(readerLogPath, { force: true });
  });

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("filters entries by --since", () => {
    fs.writeFileSync(
      logPath,
      "2026-10-15T10:00:00.000Z\tPROJ\tSENDER\tRECIPIENT\told-entry\n" +
        "2026-10-17T10:00:00.000Z\tPROJ\tSENDER\tRECIPIENT\tnew-entry\n"
    );

    const { status, stdout } = runCli(["--since", "2026-10-17T00:00:00Z"]);

    expect(status).toBe(0);
    const feed = JSON.parse(stdout);
    expect(feed).toHaveLength(1);
    expect(feed[0].subject).toBe("new-entry");
  });

  it("caps output at --limit and returns newest-first", () => {
    const lines = [];
    for (let i = 0; i < 5; i++) {
      lines.push(`2026-10-17T0${i}:00:00.000Z\tPROJ\tSENDER\tRECIPIENT\tm${i}`);
    }
    fs.writeFileSync(logPath, `${lines.join("\n")}\n`);

    const { status, stdout } = runCli(["--limit", "2"]);

    expect(status).toBe(0);
    const feed = JSON.parse(stdout);
    expect(feed).toHaveLength(2);
    expect(feed[0].subject).toBe("m4");
    expect(feed[1].subject).toBe("m3");
  });

  describe("--all and the 10000 cap (r617)", () => {
    const LINE_COUNT = 600; // above the former cap of 500

    function writeLargeLog(): void {
      const lines: string[] = [];
      for (let i = 0; i < LINE_COUNT; i++) {
        lines.push(`2026-10-17T10:00:${String(i % 60).padStart(2, "0")}.00${String(i).padStart(3, "0")}Z\tPROJ\tSENDER\tRECIPIENT\tm${i}`);
      }
      fs.writeFileSync(logPath, `${lines.join("\n")}\n`);
    }

    beforeEach(() => {
      writeLargeLog();
    });

    it("--all returns every matching entry, newest first", () => {
      const { status, stdout } = runCli(["--all"]);

      expect(status).toBe(0);
      const feed = JSON.parse(stdout);
      expect(feed).toHaveLength(LINE_COUNT);
      expect(feed[0].subject).toBe(`m${LINE_COUNT - 1}`);
      expect(feed[LINE_COUNT - 1].subject).toBe("m0");
    });

    it("--limit 600 returns 600 entries (cap raised from 500 to 10000)", () => {
      const { status, stdout, stderr } = runCli(["--limit", "600"]);

      expect(status).toBe(0);
      expect(stderr).toBe(""); // 600 is under the cap: no warning
      expect(JSON.parse(stdout)).toHaveLength(600);
    });

    it("--limit above 10000 is clamped with a stderr warning; stdout stays valid JSON", () => {
      const { status, stdout, stderr } = runCli(["--limit", "50000"]);

      expect(status).toBe(0);
      expect(stderr).toContain(
        "[activity-feed] Warning: --limit 50000 clamped to MAX_LIMIT=10000. Use --all for the full log."
      );
      expect(JSON.parse(stdout)).toHaveLength(LINE_COUNT); // every line of the fixture, cut at 10000
    });

    it("--all and --limit together exit 1 with a mutual-exclusion error", () => {
      const { status, stdout, stderr } = runCli(["--all", "--limit", "5"]);

      expect(status).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toContain("--all and --limit are mutually exclusive");
    });

    it("--limit 0 returns [] (guard)", () => {
      const { status, stdout } = runCli(["--limit", "0"]);

      expect(status).toBe(0);
      expect(JSON.parse(stdout)).toEqual([]);
    });
  });

  it("skips malformed lines (too few fields, unparseable timestamp) and returns [] when the log is missing (never crashes)", () => {
    // Best-effort: missing log -> empty array, exit 0.
    const missing = runCli([]);
    expect(missing.status).toBe(0);
    expect(JSON.parse(missing.stdout)).toEqual([]);

    fs.writeFileSync(
      logPath,
      "2026-10-17T10:00:00.000Z\tPROJ\tSENDER\tRECIPIENT\tgood-entry\n" +
        "garbage line with no tabs\n" +
        "not-a-timestamp\tPROJ\tSENDER\tRECIPIENT\tbad-timestamp\n" +
        "2026-10-17T11:00:00.000Z\tPROJ\tSENDER\ttoo-few\n"
    );

    const { status, stdout } = runCli([]);

    expect(status).toBe(0);
    const feed = JSON.parse(stdout);
    expect(feed).toHaveLength(1);
    expect(feed[0].subject).toBe("good-entry");
  });

  it("skips foreign lines with too many fields (8+) instead of silently dropping columns", () => {
    fs.writeFileSync(
      logPath,
      "2026-10-17T10:00:00.000Z\tPROJ\tSENDER\tRECIPIENT\tok\n" +
        "2026-10-17T12:00:00.000Z\tPROJ\tSENDER\tRECIPIENT\ttoo\tmany\tfields\textra\n"
    );

    const { status, stdout } = runCli([]);

    expect(status).toBe(0);
    const feed = JSON.parse(stdout);
    expect(feed).toHaveLength(1);
    expect(feed[0].subject).toBe("ok");
  });

  it("exposes harness from the 7th field of a valid 7-field line (P6 D2)", () => {
    fs.writeFileSync(
      logPath,
      "2026-10-17T10:00:00.000Z\tTEST\tARCHI\tRECIPIENT\thello\tTEST\tZCODE\n"
    );

    const { status, stdout } = runCli([]);

    expect(status).toBe(0);
    const feed = JSON.parse(stdout);
    expect(feed).toHaveLength(1);
    expect(feed[0].subject).toBe("hello");
    expect(feed[0].sender_project).toBe("TEST");
    expect(feed[0].harness).toBe("ZCODE");
  });

  it("falls back to harness=not_set for legacy 5/6-field lines and an empty 7th field", () => {
    fs.writeFileSync(
      logPath,
      "2026-10-17T10:00:00.000Z\tTEST\tARCHI\tRECIPIENT\tlegacy5\n" +
        "2026-10-17T10:01:00.000Z\tTEST\tARCHI\tRECIPIENT\tlegacy6\tTEST\n" +
        "2026-10-17T10:02:00.000Z\tTEST\tARCHI\tRECIPIENT\tempty7\tTEST\t\n"
    );

    const { status, stdout } = runCli([]);

    expect(status).toBe(0);
    // Newest-first: empty7, legacy6, legacy5.
    expect(JSON.parse(stdout).map((entry: { harness: string }) => entry.harness)).toEqual([
      "not_set",
      "not_set",
      "not_set",
    ]);
  });

  it("--source reader reads reader.log (exactly 6 fields) and skips lines with another field count", () => {
    fs.writeFileSync(
      readerLogPath,
      "2026-10-17T10:00:00.000Z\tTEST\tEXEC\tconsume\t2\tZCODE\n" +
        "2026-10-17T10:01:00.000Z\tTEST\tARCHI\tpeek\t0\t\n" +
        "2026-10-17T10:02:00.000Z\tTEST\tFIVE\tpeek\t1\n" +
        "2026-10-17T10:03:00.000Z\tTEST\tSEVEN\tpeek\t1\tZCODE\textra\n" +
        "not-a-timestamp\tTEST\tBADTS\tpeek\t1\tZCODE\n"
    );

    const { status, stdout } = runCli(["--source", "reader"]);

    expect(status).toBe(0);
    const feed = JSON.parse(stdout);
    expect(feed).toHaveLength(2); // 5-field, 7-field and bad-timestamp lines skipped
    expect(feed[1]).toEqual({
      timestamp: "2026-10-17T10:00:00.000Z",
      project: "TEST",
      handle: "EXEC",
      mode: "consume",
      count: 2,
      harness: "ZCODE",
    });
    expect(feed[0]).toEqual({
      timestamp: "2026-10-17T10:01:00.000Z",
      project: "TEST",
      handle: "ARCHI",
      mode: "peek",
      count: 0,
      harness: "not_set",
    });
  });

  it("--source defaults to activity (backward compatible) when both logs exist", () => {
    fs.writeFileSync(logPath, "2026-10-17T10:00:00.000Z\tACT\tSENDER\tRECIPIENT\tfrom-activity\n");
    fs.writeFileSync(readerLogPath, "2026-10-17T10:00:00.000Z\tREAD\tEXEC\tconsume\t1\tZCODE\n");

    const { status, stdout } = runCli([]);
    const defaultFeed = JSON.parse(stdout);
    const explicitFeed = JSON.parse(runCli(["--source", "activity"]).stdout);

    expect(status).toBe(0);
    expect(defaultFeed).toEqual(explicitFeed);
    expect(defaultFeed).toHaveLength(1);
    expect(defaultFeed[0].project).toBe("ACT");
    expect(defaultFeed[0].subject).toBe("from-activity");
  });

  it("--source reader honours --since and --limit (newest-first) and returns [] when reader.log is missing", () => {
    // Missing log -> empty array, exit 0.
    const missing = runCli(["--source", "reader"]);
    expect(missing.status).toBe(0);
    expect(JSON.parse(missing.stdout)).toEqual([]);

    fs.writeFileSync(
      readerLogPath,
      "2026-10-15T10:00:00.000Z\tTEST\tEXEC\tconsume\t1\tZCODE\n" +
        "2026-10-17T10:00:00.000Z\tTEST\tARCHI\tconsume\t3\tZCODE\n" +
        "2026-10-17T11:00:00.000Z\tTEST\tCHEF\tconsume\t1\tZCODE\n"
    );

    const { status, stdout } = runCli(["--source", "reader", "--since", "2026-10-17T00:00:00Z", "--limit", "1"]);

    expect(status).toBe(0);
    const feed = JSON.parse(stdout);
    expect(feed).toHaveLength(1);
    expect(feed[0].handle).toBe("CHEF");
  });

  it("--source without a value exits 1 with a stderr message", () => {
    fs.writeFileSync(readerLogPath, "2026-10-17T10:00:00.000Z\tTEST\tEXEC\tconsume\t1\tZCODE\n");

    const { status, stdout, stderr } = runCli(["--source"]);

    expect(status).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("Invalid --source value");
  });

  it("--source with an unknown value exits 1 with a stderr message", () => {
    fs.writeFileSync(readerLogPath, "2026-10-17T10:00:00.000Z\tTEST\tEXEC\tconsume\t1\tZCODE\n");

    const { status, stdout, stderr } = runCli(["--source", "bogus"]);

    expect(status).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("Invalid --source value");
  });

  it("exposes sender_project from the 6th field when present", () => {
    fs.writeFileSync(
      logPath,
      "2026-10-17T10:00:00.000Z\tTEST\tMAILEXPORT/ARCHI\tRECIPIENT\tcross\tMAILEXPORT\n"
    );

    const { status, stdout } = runCli([]);

    expect(status).toBe(0);
    const feed = JSON.parse(stdout);
    expect(feed).toHaveLength(1);
    expect(feed[0].project).toBe("TEST");
    expect(feed[0].sender).toBe("MAILEXPORT/ARCHI");
    expect(feed[0].sender_project).toBe("MAILEXPORT");
  });

  it("derives sender_project when the 6th field is present but empty", () => {
    fs.writeFileSync(
      logPath,
      "2026-10-17T10:00:00.000Z\tTEST\tMAILEXPORT/ARCHI\tRECIPIENT\tcross\t\n"
    );

    const { status, stdout } = runCli([]);

    expect(status).toBe(0);
    const feed = JSON.parse(stdout);
    expect(feed).toHaveLength(1);
    expect(feed[0].sender_project).toBe("MAILEXPORT"); // empty 6th -> derived prefix
  });

  it("derives sender_project for legacy 5-field lines (qualified prefix, else project field)", () => {
    fs.writeFileSync(
      logPath,
      "2026-10-17T10:00:00.000Z\tTEST\tMAILEXPORT/ARCHI\tRECIPIENT\tcross-qualified\n" +
        "2026-10-17T10:01:00.000Z\tTEST\tARCHI\tRECIPIENT\tintra-bare\n"
    );

    const { status, stdout } = runCli([]);

    expect(status).toBe(0);
    const feed = JSON.parse(stdout);
    expect(feed).toHaveLength(2);
    // Newest-first: the bare-handle line is the most recent.
    expect(feed[0].sender).toBe("ARCHI");
    expect(feed[0].sender_project).toBe("TEST"); // bare handle -> project field
    expect(feed[1].sender).toBe("MAILEXPORT/ARCHI");
    expect(feed[1].sender_project).toBe("MAILEXPORT"); // qualified -> prefix before first "/"
  });
});
