import { SaveConflict, SaveRejected } from "../../../sync/client";
import {
  readBurdenRatio,
  sameBurdenRatio,
  type AppState,
  type BurdenRatio,
} from "../../../domain/state";
import { businessState } from "../../../sync/state";
import { upgradeLegacyRatioDiff } from "../../../sync/diff-api";
import type {
  ArchivedFullWrite,
  DomainDiff,
  LocalFirstDocument,
  OutboxOperation,
  SyncMeta,
} from "./types";
import { comparableJson } from "../../../data/file-storage";
import type {
  OperationCheckResult,
  OutboxSendOutcome,
  OutboxStepResult,
  OutboxTransport,
  SingleFlightOutbox,
} from "./outbox";

const isLegacyRatio = (diff: DomainDiff) =>
  diff.path === "assumptions.budget.globalSelfShareBasisPoints";

export function needsLegacyRatioCheck(op: OutboxOperation | null) {
  return op?.diffs?.some(isLegacyRatio) === true;
}

// A receipt newer than the copy being reconciled requires another read.
// In particular, an unchanged revision is not proof of a missed POST.
export function operationResult(
  op: OutboxOperation,
  receipt: OperationCheckResult | null,
  revision?: number,
) {
  if (!receipt) return null;
  if (
    receipt.found &&
    needsLegacyRatioCheck(op) &&
    (receipt.newRevision !== op.baseRevision + 1 ||
      (revision !== undefined && revision < receipt.newRevision))
  )
    return null;
  return receipt.found;
}

// Only the queue is known never to have left the device. An open operation
// stays in its original format until the gated lookup settles its own ID.
// For a hit, replay the old projection for comparison, never a new adoption.
export function restoredLocalDocument(
  local: LocalFirstDocument,
  meta: SyncMeta,
  committed: boolean | null = null,
): LocalFirstDocument {
  const budget = local.assumptions.budget;
  if (!budget) return local;
  const queued = meta.queuedDiffs.find(isLegacyRatio);
  const pending = queued ?? meta.inFlight?.diffs?.find(isLegacyRatio);
  if (!pending || typeof pending.value !== "number") return local;
  if (meta.queuedDiffs.some((d) => d.path === "assumptions.budget.burdenRatio"))
    return local;

  const legacy = budget.globalSelfShareBasisPoints;
  const projected = (budget.burdenRatio as BurdenRatio | undefined)
    ?.burdenRatioBps;
  if ((legacy ?? projected) !== pending.value) return local;

  let burdenRatio: unknown;
  if (queued || committed === false) {
    const upgraded = upgradeLegacyRatioDiff(pending);
    if (upgraded === pending) return local;
    burdenRatio = upgraded.value;
  } else {
    // Leave an unresolved old snapshot untouched. A previous attempt may
    // already have persisted the conversion before losing its response.
    if (committed === null && legacy !== undefined) return local;
    burdenRatio = readBurdenRatio({
      globalSelfShareBasisPoints: pending.value,
    });
  }
  return {
    ...local,
    assumptions: { ...local.assumptions, budget: { burdenRatio } },
  };
}

// A read-only fallback is not a valid "confirm" diff. Display the frozen
// copy at its own ratio so unrelated edits can still be checked and shown
// while its operation is unresolved.
export function pendingDisplayBase(
  server: AppState,
  shown: LocalFirstDocument,
  op: OutboxOperation | null,
) {
  const budget = shown.assumptions.budget;
  if (!budget || !needsLegacyRatioCheck(op)) return server;
  const ratio =
    "globalSelfShareBasisPoints" in budget
      ? readBurdenRatio(budget)
      : (budget.burdenRatio as BurdenRatio | undefined);
  return ratio?.burdenRatioAdopted === false
    ? {
        ...server,
        budget: {
          ...server.budget,
          burdenRatioBps: ratio.burdenRatioBps,
          burdenRatioAdopted: false,
        },
      }
    : server;
}

/** Prefer the server's operation stamp. Without one, compare normalized
 * business payloads, never a matching revision alone. */
export function fullWriteMatchesServer(
  op: OutboxOperation,
  server: AppState,
  operation?: { id: string; revision: number },
): boolean {
  if (op.kind !== "full") return false;
  const stamp = server.cashflow?.operation ?? operation;
  if (stamp)
    return (
      stamp.id === op.operationId && stamp.revision === op.baseRevision + 1
    );
  try {
    return (
      comparableJson(JSON.stringify(businessState(op.payload))) ===
      comparableJson(JSON.stringify(server))
    );
  } catch {
    return false;
  }
}

export function archivedFullWrite(
  operation: OutboxOperation & { kind: "full" },
  localState: LocalFirstDocument,
  queuedDiffs: readonly DomainDiff[],
  observedRevision: number,
  archivedAt: string,
): ArchivedFullWrite {
  return {
    operation,
    localState,
    queuedDiffs: [...queuedDiffs],
    observedRevision,
    archivedAt,
  };
}

/** One sender per controller. The outbox owns both the CAS base and the
 * outstanding operation, including across reloads and lost responses. */
export class SaveCoordinator {
  outbox: SingleFlightOutbox;
  // Freshness of the loaded AppState. A peer's newer IDB projection alone
  // cannot supply the fields that are outside the diff protocol.
  documentRevision = 0;
  // An edit behind this operation must use the existing frozen series.
  unresolvedOperationId: string | null = null;
  #sendingId: string | null = null;

  constructor(outbox: SingleFlightOutbox) {
    this.outbox = outbox;
  }

  hasFullWrite() {
    return this.outbox.meta().inFlight?.kind === "full";
  }

  get sendingId() {
    return this.#sendingId;
  }

  // A flush can beat the first canonical read. Carry the outcome of the
  // outbox's own lookup through the existing reflection gate. A confirmed
  // step alone cannot distinguish an old receipt from a successful resend.
  async step(
    op: OutboxOperation | null,
    transport: OutboxTransport,
  ): Promise<{ result: OutboxStepResult; receipt: boolean | null }> {
    const owner = this.outbox;
    if (!op || !needsLegacyRatioCheck(op))
      return { result: await owner.step(transport), receipt: null };
    owner.checkFirst();
    let receipt: boolean | null = null;
    const result = await owner.step({
      async checkOperation(id, operation) {
        const check = await transport.checkOperation(id, operation);
        receipt = operationResult(op, check);
        return receipt === null ? null : check;
      },
      send: (operation) => transport.send(operation),
    });
    return { result, receipt };
  }

  // Keep lock acquisition and operation lookups independent of POSTs.
  async send(
    op: OutboxOperation,
    transport: OutboxTransport,
  ): Promise<OutboxSendOutcome> {
    if (this.#sendingId !== null) return { kind: "superseded" };
    this.#sendingId = op.operationId;
    try {
      return await transport.send(
        op.kind !== "full" && needsLegacyRatioCheck(op)
          ? { ...op, diffs: op.diffs.map(upgradeLegacyRatioDiff) }
          : op,
      );
    } finally {
      this.#sendingId = null;
    }
  }

  async submitFull(
    body: string,
    base: number,
    id: string,
    previous: BurdenRatio,
    dispatch: () => Promise<void>,
  ) {
    const owner = this.outbox;
    if (this.#sendingId !== null)
      throw new Error("先の変更を同期してから保存してください。");
    if (base !== owner.meta().serverRevision || base !== this.documentRevision)
      throw new SaveConflict(
        "別の端末で更新されました。再読込して内容を確認してください。",
      );
    const state = businessState(body);
    const payload = state.cashflow
      ? JSON.stringify({
          ...state,
          cashflow: {
            ...state.cashflow,
            operation: { id, revision: base + 1 },
          },
        })
      : body;
    const intent = sameBurdenRatio(previous, state.budget)
      ? "unchanged"
      : "confirm";
    if (intent === "confirm" && !state.budget.burdenRatioAdopted)
      throw Error("invalid burden ratio change");
    if (!owner.prepareFull(payload, base, id, intent))
      throw new Error("先の変更を同期してから保存してください。");
    await dispatch();
    const meta = owner.meta();
    if (
      owner === this.outbox &&
      !meta.inFlight &&
      meta.serverRevision === base + 1
    )
      return meta.serverRevision;
    if (meta.lastErrorMessage === "HTTP 409")
      throw new SaveConflict(
        "別の端末で更新されました。再読込して内容を確認してください。",
      );
    if (!meta.inFlight && meta.lastErrorMessage)
      throw new SaveRejected(
        meta.lastErrorMessage === "HTTP 413"
          ? "容量上限を超えています。元の保存を保持してください。"
          : "保存内容を確認してください。現在の確定版は保持されています。",
      );
    throw new Error("保存結果を確認できませんでした。");
  }
}
