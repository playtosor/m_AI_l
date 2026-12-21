import {
  archiveMailboxSnapshotAtPaths,
  archiveNMessagesAtPaths,
  readMailboxSnapshotFromPath,
} from "../repositories/mailbox-repo";
import { getProject } from "../repositories/projects-repo";
import { MailboxSnapshot, RosterEntry } from "../domain/types";
import { getRoster } from "../repositories/roster-repo";
import { resolveArchivePathFromMailboxPath, resolveMemberMailboxPath } from "./mail-routing";
import { withFileLock } from "../lib/lock";
import { appendReaderLog } from "../lib/reader-log";
import { resolveHarnessId } from "../lib/harness";

export interface ReadMailOptions {
  limit?: number;
  noArchive?: boolean;
  mailboxOverride?: string;
  roster?: RosterEntry[];
}

export function readMail(
  projectHandle: string,
  handle: string,
  options: ReadMailOptions = {}
): MailboxSnapshot {
  const { limit, noArchive = false, mailboxOverride, roster: rosterOverride } = options;
  const project = getProject(projectHandle);
  const roster = rosterOverride || getRoster(project.path, project.roster);
  const mailboxPath = resolveMemberMailboxPath(project.path, roster, handle, mailboxOverride);

  // Observability only (P6 D3): one reader.log line per read, written after
  // the read (outside the lock) and best-effort. Console inspection must use
  // listMessages/countMessages, never readMail — a read_mail call is
  // attributed to the mailbox owner and counts as that owner's activity.
  const logRead = (mode: "consume" | "peek", count: number): void =>
    appendReaderLog({
      timestamp: new Date().toISOString(),
      project: projectHandle,
      handle,
      mode,
      count,
      harness: resolveHarnessId(),
    });

  if (noArchive) {
    const snapshot = readMailboxSnapshotFromPath(mailboxPath);
    const peeked =
      limit !== undefined ? { ...snapshot, messages: snapshot.messages.slice(0, limit) } : snapshot;
    logRead("peek", peeked.messages.length);
    return peeked;
  }

  const archivePath = resolveArchivePathFromMailboxPath(mailboxPath);
  const snapshot = withFileLock(mailboxPath, "read_mail", () => {
    if (limit !== undefined) {
      return archiveNMessagesAtPaths(mailboxPath, archivePath, limit);
    }
    return archiveMailboxSnapshotAtPaths(mailboxPath, archivePath);
  });
  logRead("consume", snapshot.messages.length);
  return snapshot;
}
