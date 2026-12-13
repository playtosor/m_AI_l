import fs from "fs";
import os from "os";
import path from "path";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sender-key-test-"));
const mailboxPath = path.join(tempDir, "mailbox_RECIPIENT.md");
const archivePath = path.join(tempDir, "mailbox_RECIPIENT_archive.md");
const timestamp = "20240115-1430";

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

import { cancelMail } from "../services/cancel-mail";
import { editMail } from "../services/edit-mail";
import { archiveMessage } from "../services/archive-message";
import { MessageConflictError, MessageNotFoundError } from "../domain/errors";

function writeMailbox(sender: string, subject: string): void {
  fs.writeFileSync(
    mailboxPath,
    `${sender} // ${timestamp} // M // ${subject} // Legacy body\n` +
      "OTHER // 20240115-1431 // M // Other subject // Other body\n" +
      "<!-- END -->\n"
  );
}

describe("message sender key — case-insensitive matching across cancel, edit, archive", () => {
  beforeEach(() => {
    for (const file of [mailboxPath, archivePath]) {
      if (fs.existsSync(file)) fs.rmSync(file);
    }
  });

  it("cancels a legacy lowercase-sender message when passed an uppercase sender", () => {
    writeMailbox("archi", "Legacy subject");

    const removed = cancelMail("TEST", "ARCHI", "RECIPIENT", timestamp, "Legacy subject");

    expect(removed.sender).toBe("archi");
    const content = fs.readFileSync(mailboxPath, "utf8");
    expect(content).not.toContain("Legacy subject");
    expect(content).toContain("Other subject");
  });

  it("cancels a legacy qualified lowercase sender when passed an uppercase qualified sender", () => {
    writeMailbox("monprojet/archi", "Qualified subject");

    const removed = cancelMail("TEST", "monprojet/archi", "RECIPIENT", timestamp, "Qualified subject");

    expect(removed.sender).toBe("monprojet/archi");
    expect(fs.readFileSync(mailboxPath, "utf8")).not.toContain("Qualified subject");
  });

  it("does not match a different handle and leaves the mailbox unchanged", () => {
    writeMailbox("archi", "Legacy subject");
    const before = fs.readFileSync(mailboxPath, "utf8");

    expect(() =>
      cancelMail("TEST", "OTHER2", "RECIPIENT", timestamp, "Legacy subject")
    ).toThrow(MessageNotFoundError);
    expect(fs.readFileSync(mailboxPath, "utf8")).toBe(before);
  });

  it("edits a legacy lowercase-sender message and keeps the stored sender lowercase", () => {
    writeMailbox("archi", "Legacy subject");

    const result = editMail("TEST", "ARCHI", "RECIPIENT", timestamp, "Legacy subject", {
      body: "Edited body",
    });

    expect(result.mode).toBe("edited_in_place");
    expect(result.message.sender).toBe("archi");
    const content = fs.readFileSync(mailboxPath, "utf8");
    expect(content).toContain("archi // 20240115-1430 // M // Legacy subject // Edited body");
    expect(content).toContain("Other subject");
  });

  it("raises MessageConflictError when two messages differ only by sender case", () => {
    fs.writeFileSync(
      mailboxPath,
      `archi // ${timestamp} // M // Duplicate subject // A\n` +
        `ARCHI // ${timestamp} // M // Duplicate subject // B\n` +
        "<!-- END -->\n"
    );

    expect(() =>
      cancelMail("TEST", "ARCHI", "RECIPIENT", timestamp, "Duplicate subject")
    ).toThrow(MessageConflictError);
    const content = fs.readFileSync(mailboxPath, "utf8");
    expect(content).toContain("// A");
    expect(content).toContain("// B");
  });

  it("archives a legacy lowercase-sender message through the shared key matcher", () => {
    writeMailbox("archi", "Legacy subject");

    const result = archiveMessage("TEST", "RECIPIENT", "ARCHI", timestamp, "Legacy subject");

    expect(result.status).toBe("archived");
    expect(result.archived_message.sender).toBe("archi");
    expect(fs.readFileSync(mailboxPath, "utf8")).not.toContain("Legacy subject");
    expect(fs.readFileSync(archivePath, "utf8")).toContain("archi // 20240115-1430");
  });
});
