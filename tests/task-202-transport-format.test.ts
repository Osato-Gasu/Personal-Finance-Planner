import { expect, it, vi } from "vitest";
import { createHttpDiffTransport } from "../src/app/web/local-first/controller";
import type { OutboxOperation } from "../src/app/web/local-first/types";
const common = {
  operationId: "11111111-1111-4111-8111-111111111111",
  baseRevision: 1,
  createdAt: "2026-01-01T00:00:00Z",
  status: "in-flight" as const,
};
it.each<OutboxOperation>([
  { ...common, diffs: [] },
  { ...common, kind: "diff", diffs: [] },
  { ...common, kind: "full", payload: '{"x":1}' },
])("sends fixed endpoint for $kind", async (op) => {
  const fetcher = vi.fn(
    async (_url: string | URL | Request) =>
      new Response(
        JSON.stringify(
          op.kind === "full" ? { revision: 2 } : { newRevision: 2 },
        ),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  );
  const outcome = await createHttpDiffTransport(fetcher as typeof fetch).send(
    op,
  );
  expect(fetcher.mock.calls[0]?.[0]).toBe(
    op.kind === "full" ? "/api/save" : "/api/diff",
  );
  expect(outcome).toEqual({ kind: "confirmed", newRevision: 2 });
});
