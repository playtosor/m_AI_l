import fs from "fs";
import os from "os";
import path from "path";

// [OUTBOX-ORIGIN] Recipient project TEST and sender origin project MAILEXPORT,
// each a disposable dir with its own real roster.md. commonDir stands in for
// COMMON_ROOT (activity log) so nothing reaches the live common.
const recipientDir = fs.mkdtempSync(path.join(os.tmpdir(), "write-mail-outbox-origin-recipient-"));
const originDir = fs.mkdtempSync(path.join(os.tmpdir(), "write-mail-outbox-origin-origin-"));
const commonDir = fs.mkdtempSync(path.join(os.tmpdir(), "write-mail-outbox-origin-common-"));
const recipientRosterPath = path.join(recipientDir, "roster.md");
const originRosterPath = path.join(originDir, "roster.md");
const recipientMailboxPath = path.join(recipientDir, "mailbox_RECIPIENT.md");
const recipientOutboxPath = path.join(recipientDir, "outbox_ARCHI.md");
const originOutboxPath = path.join(originDir, "outbox_ARCHI.md");

jest.mock("../domain/constants", () => ({
  ...jest.requireActual("../domain/constants"),
  resolveProjectRoot: () => recipientDir,
  resolveCommonRoot: () => commonDir,
}));

// Keyed by handle like the real getProject: a mock returning the same project
// for every handle would make the T1-T3 fixtures vacuous.
jest.mock("../repositories/projects-repo", () => {
  const projects = () => [
    { name: "TEST", path: recipientDir, roster: recipientRosterPath, status: "active" },
    { name: "MAILEXPORT", path: originDir, roster: originRosterPath, status: "active" },
  ];
  const getProject = (projectHandle: string) => {
    const project = projects().find(entry => entry.name.toUpperCase() === projectHandle.toUpperCase());
    if (!project) {
      throw new ProjectNotFoundError(projectHandle);
    }
    return project;
  };
  return { getProject, getProjects: projects };
});

import { writeMail } from "../services/write-mail";
import { initMailbox } from "../repositories/mailbox-repo";
import { ProjectNotFoundError, RosterEntryNotFoundError } from "../domain/errors";

const ROSTER_HEADER = "| Handle | Role | Mailbox | Status |\n|--------|------|---------|--------|\n";
const RECIPIENT_ROW = "| RECIPIENT | Recipient Role | mailbox_RECIPIENT.md | active |";
const ARCHI_ROW = "| ARCHI | Architect | mailbox_ARCHI.md | active |";

function clearDir(dir: string): void {
  for (const entry of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  }
}

function writeRoster(rosterPath: string, rows: string[]): void {
  fs.writeFileSync(rosterPath, ROSTER_HEADER + rows.join("\n"));
}

// Silences console.warn while `run` executes and returns one string per call,
// Error arguments reduced to their message. The spy is always restored.
function captureWarns<T>(run: () => T): { value: T; warnings: string[] } {
  const warnings: string[] = [];
  const spy = jest.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    warnings.push(args.map(arg => (arg instanceof Error ? arg.message : String(arg))).join(" "));
  });
  try {
    return { value: run(), warnings };
  } finally {
    spy.mockRestore();
  }
}

describe("write-mail outbox origin [OUTBOX-ORIGIN]", () => {
  beforeEach(() => {
    clearDir(recipientDir);
    clearDir(originDir);
    clearDir(commonDir);
  });

  afterAll(() => {
    fs.rmSync(recipientDir, { recursive: true, force: true });
    fs.rmSync(originDir, { recursive: true, force: true });
    fs.rmSync(commonDir, { recursive: true, force: true });
  });

  it("T1 (mode A) writes the outbox entry in the ORIGIN project when the sender is absent from the recipient roster", () => {
    writeRoster(recipientRosterPath, [RECIPIENT_ROW]);
    writeRoster(originRosterPath, [ARCHI_ROW]);
    initMailbox(recipientDir, "RECIPIENT");
    initMailbox(originDir, "ARCHI");

    const { value: result, warnings } = captureWarns(() =>
      writeMail("TEST", "ARCHI", "RECIPIENT", "M", "Sub", "Body", undefined, "MAILEXPORT")
    );

    expect(fs.readFileSync(originOutboxPath, "utf-8")).toContain("RECIPIENT // Sub");
    expect(result.outboxWriteFailed).toBe(false);
    expect(warnings).toEqual([]);
  });

  it("T2 (mode B) writes the outbox entry ONLY in the ORIGIN project when a homonym exists in the recipient roster", () => {
    writeRoster(recipientRosterPath, [RECIPIENT_ROW, ARCHI_ROW]);
    writeRoster(originRosterPath, [ARCHI_ROW]);
    initMailbox(recipientDir, "RECIPIENT");
    initMailbox(recipientDir, "ARCHI");
    initMailbox(originDir, "ARCHI");
    const recipientOutboxBefore = fs.readFileSync(recipientOutboxPath);

    const { value: result, warnings } = captureWarns(() =>
      writeMail("TEST", "ARCHI", "RECIPIENT", "M", "Sub", "Body", undefined, "MAILEXPORT")
    );

    expect(fs.readFileSync(originOutboxPath, "utf-8")).toContain("RECIPIENT // Sub");
    expect(fs.readFileSync(recipientOutboxPath)).toEqual(recipientOutboxBefore);
    expect(result.outboxWriteFailed).toBe(false);
    expect(warnings).toEqual([]);
  });

  it("T3 (qualified sender, no origin argument) derives the outbox project from the sender prefix", () => {
    writeRoster(recipientRosterPath, [RECIPIENT_ROW]);
    writeRoster(originRosterPath, [ARCHI_ROW]);
    initMailbox(recipientDir, "RECIPIENT");
    initMailbox(originDir, "ARCHI");

    const { value: result, warnings } = captureWarns(() =>
      writeMail("TEST", "MAILEXPORT/ARCHI", "RECIPIENT", "M", "Sub", "Body")
    );

    expect(fs.readFileSync(originOutboxPath, "utf-8")).toContain("RECIPIENT // Sub");
    expect(result.outboxWriteFailed).toBe(false);
    expect(warnings).toEqual([]);
  });

  it("T4 (same project + rosterOverride) keeps resolving the outbox from the passed roster, case-insensitively", () => {
    const overrideDir = path.join(recipientDir, "override");
    const senderMailboxPath = path.join(overrideDir, "mailbox_SENDER.md");
    const senderOutboxPath = path.join(overrideDir, "outbox_SENDER.md");
    const rosterOverride = [
      { handle: "RECIPIENT", role: "Recipient Role", mailbox: "mailbox_RECIPIENT.md", status: "active" as const },
      { handle: "SENDER", role: "Sender Role", mailbox: senderMailboxPath, status: "active" as const },
    ];
    // No roster file at the recipient project's roster path: a fresh getRoster
    // would throw here.
    initMailbox(recipientDir, "RECIPIENT");
    initMailbox(overrideDir, "SENDER");

    const { value: result, warnings } = captureWarns(() =>
      writeMail("TEST", "SENDER", "RECIPIENT", "M", "Sub", "Body", undefined, "test", rosterOverride)
    );

    expect(fs.readFileSync(senderOutboxPath, "utf-8")).toContain("RECIPIENT // Sub");
    expect(result.outboxWriteFailed).toBe(false);
    expect(warnings).toEqual([]);
  });

  it("T5a (best-effort, inter-project) delivers and reports when the bare sender is absent from the ORIGIN roster", () => {
    writeRoster(recipientRosterPath, [RECIPIENT_ROW]);
    writeRoster(originRosterPath, [ARCHI_ROW]);
    initMailbox(recipientDir, "RECIPIENT");

    const { value: result, warnings } = captureWarns(() =>
      writeMail("TEST", "GHOST", "RECIPIENT", "M", "Sub", "Body", undefined, "MAILEXPORT")
    );

    expect(fs.readFileSync(recipientMailboxPath, "utf-8")).toContain("Body");
    expect(result.outboxWriteFailed).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("GHOST");
    expect(warnings[0]).toContain("MAILEXPORT");
    expect(warnings[0]).toContain(new RosterEntryNotFoundError("GHOST").message);
  });

  it("T5b (best-effort, same project) delivers and reports when the bare sender is absent from the single roster", () => {
    writeRoster(recipientRosterPath, [RECIPIENT_ROW]);
    initMailbox(recipientDir, "RECIPIENT");

    const { value: result, warnings } = captureWarns(() =>
      writeMail("TEST", "GHOST", "RECIPIENT", "M", "Sub", "Body")
    );

    expect(fs.readFileSync(recipientMailboxPath, "utf-8")).toContain("Body");
    expect(result.outboxWriteFailed).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("GHOST");
    expect(warnings[0]).toContain("TEST");
    expect(warnings[0]).toContain(new RosterEntryNotFoundError("GHOST").message);
  });

  it("T6 (I5) keeps the activity log sender_project as the raw origin, never normalized", () => {
    const cases = [
      { sender: "ARCHI", senderProjectHandle: "mailexport", expectedSenderProject: "mailexport" },
      { sender: "MAILEXPORT/ARCHI", senderProjectHandle: undefined, expectedSenderProject: "MAILEXPORT" },
      { sender: "ARCHI", senderProjectHandle: undefined, expectedSenderProject: "TEST" },
    ];
    writeRoster(recipientRosterPath, [RECIPIENT_ROW]);
    writeRoster(originRosterPath, [ARCHI_ROW]);
    initMailbox(recipientDir, "RECIPIENT");
    initMailbox(originDir, "ARCHI");

    captureWarns(() => {
      for (const testCase of cases) {
        writeMail("TEST", testCase.sender, "RECIPIENT", "M", "Sub", "Body", undefined, testCase.senderProjectHandle);
      }
    });
    const logLines = fs
      .readFileSync(path.join(commonDir, "activity.log"), "utf-8")
      .split("\n")
      .filter(Boolean);

    expect(logLines).toHaveLength(cases.length);
    cases.forEach((testCase, index) => {
      expect(logLines[index].split("\t")[5]).toBe(testCase.expectedSenderProject);
    });
  });
});
