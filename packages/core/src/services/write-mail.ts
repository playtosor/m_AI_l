import { writeMessageToPath } from "../repositories/mailbox-repo";
import { writeOutboxEntryToPath } from "../repositories/outbox-repo";
import { getProject } from "../repositories/projects-repo";
import { getRoster } from "../repositories/roster-repo";
import { RosterEntryNotFoundError } from "../domain/errors";
import { Message, OutboxEntry, RosterEntry, WriteMailResult } from "../domain/types";
import { withFileLock } from "../lib/lock";
import { getCurrentTimestamp } from "../lib/time";
import { handlesEqual } from "../lib/handles";
import {
  assertRecipientIsDeliverable,
  findRosterEntry,
  resolveMemberOutboxPath,
  resolveMemberMailboxPath,
  sanitizeMessageField,
} from "./mail-routing";
import { resolveMemberPaths } from "./member-paths";
import { sanitizeSubjectDelimiter } from "../lib/message-format";
import { resolveEffectiveSender } from "../lib/sender-resolution";
import { appendActivityLog } from "../lib/activity-log";
import { resolveHarnessId } from "../lib/harness";

/**
 * Delivers a message to the recipient's mailbox, then logs it in the sender's
 * outbox and in the cross-project activity log.
 *
 * The outbox is resolved against the sender's ORIGIN project: the explicit
 * `senderProjectHandle`, else the prefix of a qualified "PROJECT/HANDLE"
 * sender, else the current project. A same-project origin reuses the already
 * loaded `roster` (or `rosterOverride`); any other origin is resolved on
 * demand. The outbox write is best-effort: a failure only sets
 * `outboxWriteFailed` and warns once.
 *
 * Concurrency: the recipient mailbox is written under a file lock. The outbox
 * and the activity log are best-effort and written without that lock, under a
 * single-writer assumption (two concurrent sends from the same sender can lose
 * an outbox entry). On cross-project sends the origin roster is read after the
 * delivery, so a concurrent roster edit can only fail the outbox write.
 */
export function writeMail(
  projectHandle: string,
  sender: string,
  recipient: string,
  priority: "H" | "M" | "L",
  subject: string,
  body: string,
  mailboxOverride?: string,
  senderProjectHandle?: string,
  rosterOverride?: RosterEntry[]
): WriteMailResult {
  const project = getProject(projectHandle);
  const roster = rosterOverride || getRoster(project.path, project.roster);

  const recipientEntry = findRosterEntry(roster, recipient);
  if (!recipientEntry) {
    throw new RosterEntryNotFoundError(recipient);
  }
  assertRecipientIsDeliverable(recipientEntry);

  const timestamp = getCurrentTimestamp();
  const effectiveSender = resolveEffectiveSender(sender, senderProjectHandle, projectHandle);

  // Sender origin project, shared by the outbox resolution and the activity
  // log: explicit, else the prefix of a qualified sender ("PROJECT/HANDLE"),
  // else this project.
  const slashIndex = sender.indexOf("/");
  const isQualified = slashIndex >= 0;
  const bareSender = isQualified ? sender.substring(slashIndex + 1) : sender;
  const originProjectHandle =
    senderProjectHandle || (isQualified ? sender.substring(0, slashIndex) : projectHandle);

  const message: Message = {
    // S9: sanitize sender and timestamp too — the canonical message format
    // splits on ` // `, so a malicious sender containing `<!-- END -->` or
    // a timestamp payload injecting another ` // body // ...` segment
    // could escape the message envelope during round-trip parsing.
    sender: sanitizeMessageField(effectiveSender),
    timestamp: sanitizeMessageField(timestamp),
    priority,
    // The mailbox format escapes ` // ` in every field at serialization time
    // (formatMessage / escapeDelimiters), so the subject needs no pre-sanitize
    // here. The outbox below keeps its own ` ∕∕ ` guard (its format is not
    // escaped).
    subject: sanitizeMessageField(subject),
    body: sanitizeMessageField(body),
  };

  const mailboxPath = resolveMemberMailboxPath(project.path, roster, recipient, mailboxOverride);
  withFileLock(mailboxPath, "write_mail", () => {
    writeMessageToPath(mailboxPath, message);
  });

  const outboxEntry: OutboxEntry = {
    timestamp,
    recipient: sanitizeMessageField(recipient),
    // The outbox format (`timestamp // recipient // subject`) is not escaped,
    // so guard its subject against ` // ` with the dedicated sanitizer.
    subject: sanitizeMessageField(sanitizeSubjectDelimiter(subject)),
  };

  let outboxWriteFailed = false;
  try {
    // The outbox belongs to the sender's origin project, never to the
    // recipient's: a homonym there would silently capture the entry.
    const senderOutboxPath = handlesEqual(originProjectHandle, projectHandle)
      ? resolveMemberOutboxPath(project.path, roster, bareSender)
      : resolveMemberPaths(originProjectHandle, bareSender).outbox_path;
    writeOutboxEntryToPath(senderOutboxPath, outboxEntry);
  } catch (error) {
    outboxWriteFailed = true;
    console.warn(
      `[m_AI_l] Failed to write outbox entry for sender=${bareSender} origin=${originProjectHandle}:`,
      error
    );
  }

  // D1/D6: best-effort cross-project activity log, after the message is
  // durably written. appendActivityLog never throws — a log failure must not
  // affect the send.
  appendActivityLog({
    timestamp: new Date().toISOString(),
    project: projectHandle,
    sender: message.sender,
    recipient,
    subject: message.subject,
    // The log's `project` is the recipient's project (mailbox host); the
    // sender's origin project is recorded explicitly so cross-project sends
    // are distinguishable. Intra-project sends repeat the same value. Kept as
    // derived (not normalized): "Activity log case" is a separate ticket.
    sender_project: originProjectHandle,
    // Observability only (P6 D1): the harness is resolved lazily here and
    // never enters the message, the outbox or the roster.
    harness: resolveHarnessId(),
  });

  return { effectiveSender, timestamp, outboxWriteFailed };
}
