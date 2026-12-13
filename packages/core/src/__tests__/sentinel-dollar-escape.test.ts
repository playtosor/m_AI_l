import fs from "fs";
import os from "os";
import path from "path";

// [SENTINEL-ESCAPE] D3 regression matrix, one cross-services file (AGENTS.md
// L-007: shared UPPERCASE fixtures, lowercase callers).
//
// Defect under test: insertBeforeSentinel used a STRING replacement, so the
// special replacement sequences that the caller text may contain were
// interpreted by String.replace instead of being inserted literally:
//   dollar+ampersand -> reinserts the matched sentinel itself
//   dollar+backtick  -> reinserts everything before the match
//   dollar+apostrophe-> reinserts everything after the match
//   two dollars      -> collapse into one
// Every case below routes caller text carrying one of those sequences through
// a write path that goes through insertBeforeSentinel, on real temp files.

const SEQUENCES: readonly string[] = ["$&", "$`", "$'", "$$"];
const CONTROL = "plain text without any special sequence";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-escape-test-"));
const commonDir = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-escape-common-"));
const rosterFile = path.join(tempDir, "roster.md");
const mailboxPath = path.join(tempDir, "mailbox_RECIPIENT.md");
const archivePath = path.join(tempDir, "mailbox_RECIPIENT_archive.md");
const outboxPath = path.join(tempDir, "outbox_SENDER.md");

const originalCommonPath = process.env.COMMON_PATH;
process.env.COMMON_PATH = commonDir;

jest.mock("../repositories/projects-repo", () => ({
  getProject: () => ({ name: "TEST", path: tempDir, roster: rosterFile, status: "active" }),
}));

// Only the D2 error-wrap cases force a write failure, and only on one path.
let failWritePath: string | null = null;
jest.mock("../lib/fs-atomic", () => {
  const actual = jest.requireActual("../lib/fs-atomic");
  return {
    ...actual,
    writeFileAtomic: (filePath: string, content: string) => {
      if (failWritePath !== null && filePath === failWritePath) {
        throw Object.assign(new Error("forced write failure"), { code: "EACCES" });
      }
      return actual.writeFileAtomic(filePath, content);
    },
  };
});

import { insertBeforeSentinel, resetFileWithSentinel } from "../lib/sentinel";
import {
  writeMessageToPath,
  readMessagesFromPath,
  archiveMailboxSnapshotAtPaths,
  archiveOldestMessageAtPaths,
  archiveNMessagesAtPaths,
  replaceMessageInPath,
} from "../repositories/mailbox-repo";
import { writeOutboxEntryToPath, getOutboxFromPath } from "../repositories/outbox-repo";
import { archiveMessage } from "../services/archive-message";
import { editMail } from "../services/edit-mail";
import { SENTINEL } from "../domain/constants";
import { FileOperationError } from "../domain/errors";
import { Message, MessageKey } from "../domain/types";

const ROSTER =
  "| Handle | Role | Mailbox | Status |\n" +
  "|--------|------|---------|--------|\n" +
  "| RECIPIENT | Recipient Role | mailbox_RECIPIENT.md | active |\n" +
  "| SENDER | Sender Role | mailbox_SENDER.md | active |\n";

function sentinelCount(filePath: string): number {
  return fs.readFileSync(filePath, "utf-8").split(SENTINEL).length - 1;
}

function resetFiles(): void {
  for (const entry of fs.readdirSync(tempDir)) {
    fs.rmSync(path.join(tempDir, entry), { recursive: true, force: true });
  }
  fs.writeFileSync(rosterFile, ROSTER);
  resetFileWithSentinel(mailboxPath);
  resetFileWithSentinel(archivePath);
  resetFileWithSentinel(outboxPath);
}

function message(sender: string, timestamp: string, subject: string, body: string): Message {
  return { sender, timestamp, priority: "H", subject, body };
}

function keyOf(m: Message): MessageKey {
  return { sender: m.sender, timestamp: m.timestamp, subject: m.subject };
}

beforeEach(() => {
  failWritePath = null;
  resetFiles();
});

afterAll(() => {
  if (originalCommonPath !== undefined) process.env.COMMON_PATH = originalCommonPath;
  else delete process.env.COMMON_PATH;
  fs.rmSync(tempDir, { recursive: true, force: true });
  fs.rmSync(commonDir, { recursive: true, force: true });
});

describe("[SENTINEL-ESCAPE] (a) mailbox write path: send, read, second send, read again", () => {
  for (const seq of SEQUENCES) {
    it(`keeps both messages exact when fields carry ${JSON.stringify(seq)}`, () => {
      const first = message("SENDER", "20260329-1015", `subject one ${seq}`, `body one ${seq}`);
      const second = message("SENDER", "20260329-1016", `subject two ${seq}`, `body two ${seq}`);
      writeMessageToPath(mailboxPath, first);
      writeMessageToPath(mailboxPath, second);
      const messages = readMessagesFromPath(mailboxPath);
      expect(messages).toHaveLength(2);
      expect(messages[0]).toEqual(first);
      expect(messages[1]).toEqual(second);
      expect(sentinelCount(mailboxPath)).toBe(1);
    });
  }

  it("control: plain text round-trips unchanged", () => {
    const first = message("SENDER", "20260329-1015", `subject ${CONTROL}`, `body ${CONTROL}`);
    const second = message("SENDER", "20260329-1016", "second subject", "second body");
    writeMessageToPath(mailboxPath, first);
    writeMessageToPath(mailboxPath, second);
    expect(readMessagesFromPath(mailboxPath)).toEqual([first, second]);
    expect(sentinelCount(mailboxPath)).toBe(1);
  });
});

describe("[SENTINEL-ESCAPE] (b) outbox write path: recipient and subject carry the sequence", () => {
  for (const seq of SEQUENCES) {
    it(`keeps both entries intact with ${JSON.stringify(seq)}`, () => {
      const first = { timestamp: "20260329-1015", recipient: `RECIPIENT${seq}`, subject: `subject${seq}` };
      const second = { timestamp: "20260329-1016", recipient: `OTHER${seq}`, subject: `other${seq}` };
      writeOutboxEntryToPath(outboxPath, first);
      writeOutboxEntryToPath(outboxPath, second);
      expect(getOutboxFromPath(outboxPath)).toEqual([first, second]);
      expect(sentinelCount(outboxPath)).toBe(1);
    });
  }
});

describe("[SENTINEL-ESCAPE] (c) archive write paths: global, oldest, N, targeted", () => {
  for (const seq of SEQUENCES) {
    it(`global archive: exact content, one sentinel, next archived message visible (${JSON.stringify(seq)})`, () => {
      const first = message("SENDER", "20260329-1015", `subject ${seq}`, `body ${seq}`);
      const second = message("SENDER", "20260329-1016", "second", "second body");
      writeMessageToPath(mailboxPath, first);
      writeMessageToPath(mailboxPath, second);
      archiveMailboxSnapshotAtPaths(mailboxPath, archivePath);
      expect(sentinelCount(archivePath)).toBe(1);
      expect(readMessagesFromPath(archivePath)).toEqual([first, second]);
      expect(readMessagesFromPath(mailboxPath)).toHaveLength(0);
      // The next archived message is still visible after a further archive.
      const third = message("SENDER", "20260329-1017", "third", "third body");
      writeMessageToPath(mailboxPath, third);
      archiveMailboxSnapshotAtPaths(mailboxPath, archivePath);
      const archived = readMessagesFromPath(archivePath);
      expect(archived).toHaveLength(3);
      expect(archived[2]).toEqual(third);
      expect(sentinelCount(archivePath)).toBe(1);
    });

    it(`oldest archive: exact content, one sentinel, next archived message visible (${JSON.stringify(seq)})`, () => {
      const first = message("SENDER", "20260329-1015", `subject ${seq}`, `body ${seq}`);
      const second = message("SENDER", "20260329-1016", "second", "second body");
      writeMessageToPath(mailboxPath, first);
      writeMessageToPath(mailboxPath, second);
      const archivedFirst = archiveOldestMessageAtPaths(mailboxPath, archivePath);
      expect(archivedFirst).toEqual(first);
      expect(sentinelCount(archivePath)).toBe(1);
      expect(readMessagesFromPath(archivePath)).toEqual([first]);
      // The next archive moves the new oldest ("second"), still exact.
      archiveOldestMessageAtPaths(mailboxPath, archivePath);
      const archived = readMessagesFromPath(archivePath);
      expect(archived).toEqual([first, second]);
      expect(sentinelCount(archivePath)).toBe(1);
    });

    it(`archive N: exact content, one sentinel, next archived message visible (${JSON.stringify(seq)})`, () => {
      const first = message("SENDER", "20260329-1015", `subject ${seq}`, `body ${seq}`);
      const second = message("SENDER", "20260329-1016", "second", "second body");
      const third = message("SENDER", "20260329-1017", "third", "third body");
      writeMessageToPath(mailboxPath, first);
      writeMessageToPath(mailboxPath, second);
      archiveNMessagesAtPaths(mailboxPath, archivePath, 1);
      expect(sentinelCount(archivePath)).toBe(1);
      expect(readMessagesFromPath(archivePath)).toEqual([first]);
      // The next archive call picks up both remaining messages, still exact.
      writeMessageToPath(mailboxPath, third);
      archiveNMessagesAtPaths(mailboxPath, archivePath, 2);
      const archived = readMessagesFromPath(archivePath);
      expect(archived).toEqual([first, second, third]);
      expect(sentinelCount(archivePath)).toBe(1);
    });

    it(`targeted archive (archive-message service): exact content, one sentinel, next message visible (${JSON.stringify(seq)})`, () => {
      const first = message("SENDER", "20260329-1015", `subject ${seq}`, `body ${seq}`);
      writeMessageToPath(mailboxPath, first);
      writeMessageToPath(mailboxPath, message("SENDER", "20260329-1016", "second", "second body"));
      const result = archiveMessage("TEST", "RECIPIENT", "SENDER", "20260329-1015", `subject ${seq}`);
      expect(result.status).toBe("archived");
      expect(result.archived_message).toEqual(first);
      expect(sentinelCount(archivePath)).toBe(1);
      expect(readMessagesFromPath(archivePath)).toEqual([first]);
      archiveMessage("TEST", "RECIPIENT", "SENDER", "20260329-1016", "second");
      const archived = readMessagesFromPath(archivePath);
      expect(archived).toHaveLength(2);
      expect(archived[1].subject).toBe("second");
      expect(sentinelCount(archivePath)).toBe(1);
    });
  }
});

describe("[SENTINEL-ESCAPE] (d) edit paths: in-place edit and correction path", () => {
  for (const seq of SEQUENCES) {
    it(`in-place edit keeps the sequence, and a later send still parses (${JSON.stringify(seq)})`, () => {
      const original = message("SENDER", "20260329-1015", `subject ${seq}`, `body ${seq}`);
      writeMessageToPath(mailboxPath, original);
      const updated = message("SENDER", "20260329-1015", `subject ${seq}`, `body updated ${seq}`);
      replaceMessageInPath(mailboxPath, keyOf(original), updated);
      // The in-place path rewrites the whole file (rewriteMailboxWithLines):
      // no replace-with-string, so it is safe by design. A later send goes
      // through insertBeforeSentinel again and must stay intact too.
      const later = message("SENDER", "20260329-1016", `later ${seq}`, `later body ${seq}`);
      writeMessageToPath(mailboxPath, later);
      const messages = readMessagesFromPath(mailboxPath);
      expect(messages).toHaveLength(2);
      expect(messages[0]).toEqual(updated);
      expect(messages[1]).toEqual(later);
      expect(sentinelCount(mailboxPath)).toBe(1);
    });

    it(`correction path delivers a message that reads back exact (${JSON.stringify(seq)})`, () => {
      writeMessageToPath(mailboxPath, message("SENDER", "20260329-1015", `original ${seq}`, `body ${seq}`));
      const result = editMail("TEST", "SENDER", "RECIPIENT", "20260329-9999", `original ${seq}`, {
        subject: `fixed ${seq}`,
        body: `fixed body ${seq}`,
      });
      expect(result.mode).toBe("correction_sent");
      expect(sentinelCount(mailboxPath)).toBe(1);
      const messages = readMessagesFromPath(mailboxPath);
      expect(messages).toHaveLength(2);
      const correction = messages.find(m => m.subject.startsWith("CORRECTION:"));
      expect(correction).toBeDefined();
      expect(correction!.subject).toBe(`CORRECTION: fixed ${seq}`);
      expect(correction!.body).toContain(`Original subject: original ${seq}`);
      expect(correction!.body).toContain(`fixed body ${seq}`);
    });
  }
});

describe("[SENTINEL-ESCAPE] (e) S9 dedicated guard", () => {
  it("a body carrying dollar+ampersand embeds no second sentinel and the next message is its own message", () => {
    writeMessageToPath(mailboxPath, message("SENDER", "20260329-1015", "with sequence", "body with $& inside"));
    const plain = message("SENDER", "20260329-1016", "plain", "plain body");
    writeMessageToPath(mailboxPath, plain);
    expect(sentinelCount(mailboxPath)).toBe(1);
    const messages = readMessagesFromPath(mailboxPath);
    expect(messages).toHaveLength(2);
    expect(messages[0].body).toBe("body with $& inside");
    expect(messages[1]).toEqual(plain);
  });
});

describe("[SENTINEL-ESCAPE] (D2) error wrap: inner cause preserved, prefix kept, not-found not masked", () => {
  it("missing sentinel: the deliberate not-found error is carried, not masked", () => {
    fs.writeFileSync(mailboxPath, "no sentinel here\n");
    let thrown: unknown;
    try {
      insertBeforeSentinel(mailboxPath, "x");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(FileOperationError);
    const message = (thrown as Error).message;
    expect(message).toContain("Failed to insert content before sentinel");
    expect(message).toContain("Sentinel not found");
  });

  it("write failure: inner message, code and cause are carried, prefix kept", () => {
    failWritePath = mailboxPath;
    let thrown: unknown;
    try {
      insertBeforeSentinel(mailboxPath, "x");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(FileOperationError);
    const err = thrown as FileOperationError & { code?: unknown; cause?: unknown };
    expect(err.message).toContain("Failed to insert content before sentinel");
    expect(err.message).toContain("forced write failure");
    expect(err.code).toBe("EACCES");
    expect(err.cause).toBeInstanceOf(Error);
    expect((err.cause as Error).message).toBe("forced write failure");
  });
});
