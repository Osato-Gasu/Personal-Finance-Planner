import { expect, it } from "vitest";
import { SingleFlightOutbox } from "../src/app/web/local-first/outbox";
import { createEmptySyncMeta } from "../src/app/web/local-first/types";
it("checks persisted in-flight full operation before sending", async () => {
  const meta = createEmptySyncMeta(1);
  meta.inFlight = {
    kind: "full",
    payload: '{"test":true}',
    operationId: "11111111-1111-4111-8111-111111111111",
    baseRevision: 1,
    createdAt: "2026-01-01T00:00:00Z",
    status: "in-flight",
  };
  const calls: string[] = [];
  const outbox = new SingleFlightOutbox({ initialMeta: meta });
  await outbox.step({
    send: () => {
      calls.push("send");
      return Promise.resolve({ kind: "confirmed", newRevision: 2 });
    },
    checkOperation: () => {
      calls.push("lookup");
      return Promise.resolve({ found: true, newRevision: 2 });
    },
  });
  console.log("OBSERVED_ORDER", JSON.stringify(calls));
  expect(calls).toEqual(["lookup"]);
});
