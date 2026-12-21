export type FailureClassification =
  | { kind: "transient"; retryable: true; reason: string }
  | { kind: "permanent"; retryable: false; reason: string };

export const ESCALATION_THRESHOLDS = {
  /** Online unsynced duration before escalating to ぴぴ (3 minutes). */
  unsyncedDurationMs: 3 * 60 * 1000,
  /** Consecutive failures required alongside unsynced duration. */
  consecutiveFailures: 3,
  /** Initial transient retry backoff in ms. */
  baseBackoffMs: 2_000,
  /** Maximum transient retry backoff in ms. */
  maxBackoffMs: 30_000,
} as const;

/**
 * Classifies an HTTP status or transport failure according to the finalized policy:
 * - Transient (retry with backoff): offline, timeout, 5xx, 429
 * - Permanent (stop retrying, escalate immediately): 400, 422, unrecoverable 401/403
 */
export function classifySyncFailure(input: {
  status?: number;
  offline?: boolean;
  timeout?: boolean;
  recoverableAuth?: boolean;
}): FailureClassification {
  if (input.offline) {
    return { kind: "transient", retryable: true, reason: "offline" };
  }
  if (input.timeout) {
    return { kind: "transient", retryable: true, reason: "timeout" };
  }
  const status = input.status;
  if (status === 429) {
    return { kind: "transient", retryable: true, reason: "rate-limited" };
  }
  if (status !== undefined && status >= 500 && status <= 599) {
    return {
      kind: "transient",
      retryable: true,
      reason: `server-${String(status)}`,
    };
  }
  if (status === 401 || status === 403) {
    if (input.recoverableAuth) {
      return {
        kind: "transient",
        retryable: true,
        reason: `auth-refresh-${String(status)}`,
      };
    }
    return {
      kind: "permanent",
      retryable: false,
      reason: `auth-${String(status)}`,
    };
  }
  if (status === 400 || status === 422) {
    return {
      kind: "permanent",
      retryable: false,
      reason: `validation-${String(status)}`,
    };
  }
  if (status !== undefined && status >= 400 && status < 500) {
    return {
      kind: "permanent",
      retryable: false,
      reason: `client-${String(status)}`,
    };
  }
  return { kind: "transient", retryable: true, reason: "network-error" };
}

export function computeBackoffMs(consecutiveFailures: number): number {
  const step = Math.max(0, consecutiveFailures - 1);
  return Math.min(
    ESCALATION_THRESHOLDS.baseBackoffMs * 2 ** step,
    ESCALATION_THRESHOLDS.maxBackoffMs,
  );
}

export interface EscalationDecision {
  shouldEscalate: boolean;
  reason:
    | "none"
    | "idb-write-failure"
    | "permanent-error"
    | "prolonged-online-unsynced";
}

/**
 * Determines whether a sync issue must be escalated to ぴぴ.
 * Plain offline NEVER escalates.
 */
export function shouldEscalateSyncIssue(params: {
  idbWriteFailed: boolean;
  lastErrorKind: "transient" | "permanent" | null;
  online: boolean;
  unsyncedSinceMs: number | null;
  nowMs: number;
  consecutiveFailures: number;
}): EscalationDecision {
  if (params.idbWriteFailed) {
    return { shouldEscalate: true, reason: "idb-write-failure" };
  }
  if (params.lastErrorKind === "permanent") {
    return { shouldEscalate: true, reason: "permanent-error" };
  }
  if (
    params.online &&
    params.unsyncedSinceMs !== null &&
    params.consecutiveFailures >= ESCALATION_THRESHOLDS.consecutiveFailures &&
    params.nowMs - params.unsyncedSinceMs >=
      ESCALATION_THRESHOLDS.unsyncedDurationMs
  ) {
    return { shouldEscalate: true, reason: "prolonged-online-unsynced" };
  }
  return { shouldEscalate: false, reason: "none" };
}
