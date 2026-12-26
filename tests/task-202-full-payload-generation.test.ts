import { expect, it } from "vitest";
import { MemoryLocalFirstBackend } from "../src/app/web/local-first/idb-store";
import {
  createEmptyDocument,
  createEmptySyncMeta,
} from "../src/app/web/local-first/types";
it("advances storage generation when full payload changes", async () => {
  const backend = new MemoryLocalFirstBackend();
  const meta = createEmptySyncMeta(1);
  const op = {
    operationId: "11111111-1111-4111-8111-111111111111",
    baseRevision: 1,
    createdAt: "2026-01-01T00:00:00Z",
    status: "in-flight" as const,
    kind: "full" as const,
    payload: "first",
  };
  meta.inFlight = op;
  const snapshot = {
    localState: createEmptyDocument(),
    committedBase: createEmptyDocument(),
    syncMeta: meta,
  };
  const readGeneration = async () => {
    const gate = (await backend.readAll())?.gate;
    if (!gate) throw new Error("Missing operation gate");
    return gate.saveGeneration;
  };
  await backend.writeAtomic(snapshot);
  const before = await readGeneration();
  await backend.writeAtomic({
    ...snapshot,
    syncMeta: { ...meta, inFlight: { ...op, payload: "second" } },
  });
  const after = await readGeneration();
  expect(after).toBeGreaterThan(before);
});
