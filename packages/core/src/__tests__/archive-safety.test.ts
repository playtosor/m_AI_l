import fs from "fs";
import os from "os";
import path from "path";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "archive-safety-test-"));
const mailboxPath = path.join(tempDir, "mailbox_RECIPIENT.md");
const archivePath = path.join(tempDir, "mailbox_RECIPIENT_archive.md");
const timestamp = "20240115-1430";
let failWriteFor: "archive" | "mailbox" | null = null;

jest.mock("../repositories/projects-repo", () => ({
  getProject: () => ({ name: "TEST", path: tempDir, roster: "roster.md", status: "active" }),
}));
jest.mock("../repositories/roster-repo", () => ({
  getRoster: () => [
    { handle: "RECIPIENT", role: "Agent", mailbox: "mailbox_RECIPIENT.md", status: "active" },
  ],
}));
jest.mock("../lib/lock", () => ({
  withFileLock: (_path: string, _op: string, cb: () => unknown) => cb(),
}));
jest.mock("../lib/fs-atomic", () => {
  const actual = jest.requireActual("../lib/fs-atomic");
  return {
    ...actual,
    writeFileAtomic: (filePath: string, content: string) => {
      if (filePath === mailboxPath && failWriteFor === "mailbox") {
        throw new Error("forced mailbox write failure");
      }
      if (filePath === archivePath && failWriteFor === "archive") {
        throw new Error("forced archive write failure");
      }
      return actual.writeFileAtomic(filePath, content);
    },
  };
});

import { archiveMessage } from "../services/archive-message";
import { MessageNotFoundError } from "../domain/errors";

function writeFixture(): void {
  fs.writeFileSync(
    mailboxPath,
    `ARCHI // ${timestamp} // M // Target subject // Target body\n` +
      "OTHER // 20240115-1431 // M // Other subject // Other body\n" +
      "<!-- END -->\n"
  );
  fs.writeFileSync(archivePath, "<!-- END -->\n");
}

function runArchive(): void {
  archiveMessage("TEST", "RECIPIENT", "ARCHI", timestamp, "Target subject");
}

describe("archiveMessage — write order and failure safety", () => {
  beforeEach(() => {
    failWriteFor = null;
    writeFixture();
  });

  it("archive append failure propagates and leaves the message in the mailbox, absent from the archive", () => {
    failWriteFor = "archive";

    expect(() => runArchive()).toThrow(/Failed to insert content before sentinel/);
    expect(fs.readFileSync(mailboxPath, "utf8")).toContain("Target subject");
    expect(fs.readFileSync(archivePath, "utf8")).not.toContain("Target subject");
  });

  it("mailbox rewrite failure propagates with the message in the archive AND still in the mailbox", () => {
    failWriteFor = "mailbox";

    expect(() => runArchive()).toThrow("forced mailbox write failure");
    expect(fs.readFileSync(archivePath, "utf8")).toContain("Target subject");
    // The mailbox write is mocked to fail before any byte is written, so the
    // original message survives there too: the failure leaves a duplicate.
    expect(fs.readFileSync(mailboxPath, "utf8")).toContain("Target subject");
  });

  it("normal archive moves the message to the archive and removes it from the mailbox", () => {
    const result = archiveMessage("TEST", "RECIPIENT", "ARCHI", timestamp, "Target subject");

    expect(result.status).toBe("archived");
    expect(result.archived_message.sender).toBe("ARCHI");
    expect(fs.readFileSync(archivePath, "utf8")).toContain("Target subject");
    const mailbox = fs.readFileSync(mailboxPath, "utf8");
    expect(mailbox).not.toContain("Target subject");
    expect(mailbox).toContain("Other subject");
  });

  it("no matching message throws and leaves both files untouched", () => {
    const mailboxBefore = fs.readFileSync(mailboxPath, "utf8");
    const archiveBefore = fs.readFileSync(archivePath, "utf8");

    expect(() =>
      archiveMessage("TEST", "RECIPIENT", "ARCHI", timestamp, "Unknown subject")
    ).toThrow(MessageNotFoundError);
    expect(fs.readFileSync(mailboxPath, "utf8")).toBe(mailboxBefore);
    expect(fs.readFileSync(archivePath, "utf8")).toBe(archiveBefore);
  });
});
