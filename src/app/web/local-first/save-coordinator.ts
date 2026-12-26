import { SaveConflict, SaveRejected } from "../../../sync/client";
import { sameBurdenRatio, type BurdenRatio } from "../../../domain/state";
import { businessState } from "../../../sync/state";
import type { OutboxOperation } from "./types";
import type {
  OutboxSendOutcome,
  OutboxTransport,
  SingleFlightOutbox,
} from "./outbox";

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

  // Keep lock acquisition and operation lookups independent of POSTs.
  async send(
    op: OutboxOperation,
    transport: OutboxTransport,
  ): Promise<OutboxSendOutcome> {
    if (this.#sendingId !== null) return { kind: "superseded" };
    this.#sendingId = op.operationId;
    try {
      return await transport.send(op);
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
