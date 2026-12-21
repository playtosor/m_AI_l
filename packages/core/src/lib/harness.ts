// Harness id — observability metadata stamped into activity.log / reader.log.
// It names the harness (Claude Code, ZCode, OpenCode, ...) that performed a
// send or a read. Metadata ONLY: it never enters the message envelope, the
// mailbox / archive / outbox files, the roster, the handle syntax or the
// sender resolution.

const HARNESS_ENV_VAR = "M_AI_L_HARNESS";
const HARNESS_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;

/** Token written to the logs when no valid harness id is configured. */
export const HARNESS_NOT_SET = "not_set";

// Invalid values already warned about in this process (warn once per value).
const warnedValues = new Set<string>();

/**
 * Resolve the harness id from the `M_AI_L_HARNESS` environment variable,
 * LAZILY on every call — never memoized, a session may re-export it.
 * The value is trimmed, validated against `^[A-Za-z0-9_-]{1,32}$` and
 * normalized to UPPERCASE.
 *
 * Absent or empty → `not_set`, silently: that is the documented default.
 * Invalid → `not_set` + one warning per distinct value per process.
 *
 * Never throws: a bad harness id must never block a send or a read.
 */
export function resolveHarnessId(): string {
  const raw = process.env[HARNESS_ENV_VAR]?.trim();
  if (!raw) {
    return HARNESS_NOT_SET;
  }
  if (HARNESS_ID_RE.test(raw)) {
    return raw.toUpperCase();
  }

  if (!warnedValues.has(raw)) {
    warnedValues.add(raw);
    console.warn(
      `[harness] Invalid ${HARNESS_ENV_VAR} value ${JSON.stringify(raw)}: expected /^[A-Za-z0-9_-]{1,32}$/, logging as "${HARNESS_NOT_SET}".`
    );
  }
  return HARNESS_NOT_SET;
}
