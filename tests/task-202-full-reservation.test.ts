import { expect, it } from "vitest";
import { SingleFlightOutbox } from "../src/app/web/local-first/outbox";
import { createEmptySyncMeta } from "../src/app/web/local-first/types";

it("reserves a full operation at the current revision without replacing it", () => {
  const outbox = new SingleFlightOutbox({
    initialMeta: createEmptySyncMeta(7),
    createId: () => "operation-1",
  });
  expect(outbox.prepareFull('{"value":1}')).toBe(true);
  const reserved = outbox.meta().inFlight;
  expect(reserved).toMatchObject({
    kind: "full",
    payload: '{"value":1}',
    operationId: "operation-1",
    baseRevision: 7,
  });
  expect(outbox.prepareFull('{"value":2}')).toBe(false);
  expect(outbox.meta().inFlight).toEqual(reserved);
});
