import { expect, it } from "vitest";
import { MemoryLocalFirstBackend } from "../src/app/web/local-first/idb-store";
import {
  createEmptyDocument,
  createEmptySyncMeta,
} from "../src/app/web/local-first/types";
it("retains old records without inventing a kind", async () => {
  const backend = new MemoryLocalFirstBackend();
  const meta = createEmptySyncMeta(1);
  const op = {
    operationId: "11111111-1111-4111-8111-111111111111",
    baseRevision: 1,
    diffs: [],
    createdAt: "2026-01-01T00:00:00Z",
    status: "in-flight" as const,
  };
  meta.inFlight = op;
  await backend.writeAtomic({
    localState: createEmptyDocument(),
    committedBase: createEmptyDocument(),
    syncMeta: meta,
  });
  expect((await backend.readAll())!.syncMeta.inFlight).toEqual(op);
});
it("retains full payload in a new reader", async () => {
  const backend = new MemoryLocalFirstBackend();
  const meta = createEmptySyncMeta(1);
  const op = {
    operationId: "11111111-1111-4111-8111-111111111111",
    baseRevision: 1,
    createdAt: "2026-01-01T00:00:00Z",
    status: "in-flight" as const,
    kind: "full" as const,
    payload: '{"sample":true}',
  };
  meta.inFlight = op;
  await backend.writeAtomic({
    localState: createEmptyDocument(),
    committedBase: createEmptyDocument(),
    syncMeta: meta,
  });
  expect((await backend.readAll())!.syncMeta.inFlight).toEqual(op);
});
