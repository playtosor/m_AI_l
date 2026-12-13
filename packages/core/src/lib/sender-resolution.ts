import { handlesEqual, normalizeHandle, parseQualifiedHandle } from "./handles";

export function resolveEffectiveSender(
  sender: string,
  senderProjectHandle: string | undefined,
  targetProjectHandle: string
): string {
  if (!senderProjectHandle || senderProjectHandle === '') {
    return normalizeHandle(sender);
  }
  if (handlesEqual(senderProjectHandle, targetProjectHandle)) {
    // Same-project sender: normalize to the bare uppercase handle so write-time
    // and read-time (archive/edit/cancel/delete) resolution agree. The sender
    // may already be qualified as "PROJECT/HANDLE" — strip the prefix.
    const idx = sender.indexOf("/");
    if (idx > 0) {
      return normalizeHandle(sender.substring(idx + 1));
    }
    return normalizeHandle(sender);
  }
  // Cross-project sender: qualify with the origin project, but avoid double
  // qualification when the sender already carries a prefix. A sender qualified
  // with a DIFFERENT project must drop that prefix: two slashes would fail
  // SENDER_RE on read and make the written message invisible.
  const parsed = parseQualifiedHandle(sender);
  if (parsed.project && handlesEqual(parsed.project, senderProjectHandle)) {
    return `${parsed.project}/${parsed.handle}`;
  }
  const handle = parsed.project ? parsed.handle : normalizeHandle(sender);
  return `${normalizeHandle(senderProjectHandle)}/${handle}`;
}