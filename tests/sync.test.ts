import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import worker, { type Env } from "../src/sync/worker";
import { limit, type Current } from "../src/sync/state";
import {
  exchange,
  key,
  readOffline,
  remember,
  forget,
  invalidation,
} from "../src/sync/client";
import { syntheticHistory } from "./fixtures/migration";
import { deriveScheduledBudget } from "../src/domain/cashflow-sources";
import { confirmSourceLink } from "../src/domain/cashflow-projection";
import {
  emptyCashflow,
  storeNisaPlan,
  type CashflowState,
} from "../src/domain/cashflow";
import type { NisaCashPlan } from "../src/domain/nisa-cashflow";
import { initialSavings } from "../src/domain/savings";
import { reduceState } from "../src/domain/state";
import { adultNisaRule2024 } from "../src/rules/jp/nisa/rules-2024";
import {
  previewMigration,
  migrationInventory,
} from "../src/data/migration-preview";

const db = new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"));
const env: Env = {
  ORIGIN: "https://synthetic.invalid",
  ISSUER: "https://synthetic.cloudflareaccess.com",
  AUDIENCE: "synthetic",
  OWNER_EMAIL: "owner@example.invalid",
  DB: {
    prepare(sql) {
      const query = db.prepare(sql);
      let values: (string | number)[] = [];
      return {
        bind(...args) {
          values = args;
          return this;
        },
        first<T>() {
          return Promise.resolve((query.get(...values) ?? null) as T | null);
        },
      };
    },
  },
  ASSETS: { fetch: () => Promise.resolve(new Response("asset")) },
};
const pair = await generateKeyPair("RS256");
function sign(
  email = env.OWNER_EMAIL,
  aud = env.AUDIENCE,
  exp = "5m",
  issuer = env.ISSUER,
) {
  return new SignJWT({ email, type: "app" })
    .setProtectedHeader({ alg: "RS256", kid: "synthetic" })
    .setSubject("synthetic")
    .setIssuedAt()
    .setExpirationTime(exp)
    .setAudience(aud)
    .setIssuer(issuer)
    .sign(pair.privateKey);
}
const valid = await sign();
beforeAll(async () => {
  const jwk = await exportJWK(pair.publicKey);
  vi.stubGlobal("fetch", () =>
    Promise.resolve(Response.json({ keys: [{ ...jwk, kid: "synthetic" }] })),
  );
});
afterAll(() => {
  db.close();
  vi.unstubAllGlobals();
});
function call(
  path = "state",
  revision = 0,
  body?: string,
  token = valid,
  origin = env.ORIGIN,
  operationId?: string,
) {
  return worker.fetch(
    new Request(env.ORIGIN + "/api/" + path, {
      headers: {
        "Cf-Access-Jwt-Assertion": token,
        Origin: origin,
        "If-Match": '"' + String(revision) + '"',
        "Content-Type": "application/json",
        ...(operationId ? { "X-Pfp-Operation-Id": operationId } : {}),
      },
      ...(body === undefined ? {} : { method: "POST", body }),
    }),
    env,
  );
}
const current = async () => (await (await call()).json()) as Current;
const history = syntheticHistory();
const raw = JSON.stringify(history);
it("isolates the origin, validates signed identities and denies anonymous assets", async () => {
  for (const token of [
    "",
    "invalid",
    await sign("other@example.invalid"),
    await sign(undefined, "another"),
    await sign(undefined, undefined, "-1h"),
    await sign(undefined, undefined, undefined, "https://wrong.invalid"),
    valid.slice(0, -5) + "aaaaa",
  ]) {
    const result = await call("state", 0, undefined, token);
    expect(result.status).toBe(403);
    expect(await result.json()).toBeNull();
    expect(result.headers.get("Cache-Control")).toContain("no-store");
  }
  expect((await worker.fetch(new Request(env.ORIGIN), env)).status).toBe(403);
  expect(
    (
      await worker.fetch(
        new Request("https://preview.invalid", {
          headers: { "Cf-Access-Jwt-Assertion": valid },
        }),
        env,
      )
    ).status,
  ).toBe(403);
  expect(
    (await call("import", 0, raw, valid, "https://other.invalid")).status,
  ).toBe(403);
});
it("imports once, serializes concurrent writers, restores and rolls back failed history writes", async () => {
  expect(await current()).toBeNull();
  const source = await previewMigration({
    kind: "localStorage",
    key: "personal-finance-planner:state:v10",
    storage: {
      getItem: () => raw,
      setItem() {
        throw Error();
      },
      removeItem() {
        throw Error();
      },
    },
  });
  const payload = await source.confirm(migrationInventory(history));
  expect((await call("import", 0, payload)).status).toBe(200);
  expect((await call("import", 0, raw)).status).toBe(409);
  expect(JSON.parse((await current()).payload)).toEqual(history);
  const a = raw.replace("本人", "合成PC"),
    b = raw.replace("本人", "合成携帯");
  const results = await Promise.all([call("save", 1, a), call("save", 1, b)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const winner = await current();
  expect(winner.payload).toBe(results[0].ok ? a : b);
  expect(winner.history).toEqual([1]);
  expect((await call("save", 1, raw)).status).toBe(409);
  expect(await current()).toEqual(winner);
  db.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON app_state_history BEGIN SELECT RAISE(ABORT,'test'); END;",
  );
  expect((await call("save", 2, raw)).status).toBe(503);
  db.exec("DROP TRIGGER fail");
  expect(await current()).toEqual(winner);
  for (let n = 2; n < 33; n++)
    expect((await call("save", n, n % 2 ? b : a)).status).toBe(200);
  const before = await current();
  expect(before.history).toEqual(Array.from({ length: 30 }, (_, i) => 32 - i));
  expect((await call("restore", 33, "2")).status).toBe(409);
  expect((await call("restore", 32, "3")).status).toBe(409);
  expect(await current()).toEqual(before);
  expect((await call("restore", 33, "4")).status).toBe(200);
  expect(await current()).toMatchObject({ revision: 34, payload: b });
  expect((await current()).history).toHaveLength(30);
  const full = raw + " ".repeat(limit - new TextEncoder().encode(raw).length);
  expect((await call("save", 34, full)).status).toBe(200);
  const after = await current();
  expect((await call("save", 35, full + "あ")).status).toBe(413);
  expect((await call("save", 35, '{"invalid":true}')).status).toBe(400);
  expect(await current()).toEqual(after);
});
it("confirms a legacy save atomically without creating cashflow or reviving its stamp on restore", async () => {
  const original = await current();
  const id = crypto.randomUUID();
  await expect(current()).resolves.not.toHaveProperty("operation");
  expect(
    (await call("save", original.revision, raw, valid, env.ORIGIN, "invalid"))
      .status,
  ).toBe(400);
  expect(await current()).toEqual(original);

  const body = raw.replace("本人", "合成保存");
  const save = (revision: number) =>
    call("save", revision, body, valid, env.ORIGIN, id);
  expect((await save(original.revision)).status).toBe(200);
  const committed = await current();
  expect(committed).toMatchObject({
    revision: original.revision + 1,
    payload: body,
    operation: { id, revision: original.revision + 1 },
  });
  expect(JSON.parse(committed.payload)).not.toHaveProperty("cashflow");
  expect((await save(original.revision)).status).toBe(409);
  expect(await current()).toEqual(committed);
  expect((await call("save", committed.revision, raw)).status).toBe(200);
  expect(
    (await call("restore", committed.revision + 1, String(committed.revision)))
      .status,
  ).toBe(200);
  expect(await current()).toMatchObject({
    revision: committed.revision + 2,
    payload: body,
  });
  await expect(current()).resolves.not.toHaveProperty("operation");
});
it("accepts a source-only approval and rejects an unverified change to its stop scope", async () => {
  const before = await current();
  const state = syntheticHistory();
  state.budget.mode = "simple";
  state.budget.simpleMonthlyExpenseYen = 100;
  const [scenario] = initialSavings("member-self");
  const opening = { date: "2098-12-31", yen: 1000 };
  scenario.opening = { mode: "manual", ...opening };
  state.savingsScenarios = [scenario];
  const source = deriveScheduledBudget(
    state,
    scenario.memberId,
    "2099-01",
    new Map([["simple", "2099-01-20"]]),
    "living",
    "v1",
  );
  const approval = confirmSourceLink(
    state,
    scenario,
    opening,
    { ...emptyCashflow, schedules: [source] },
    [source],
    "2099-01-01",
  );
  const save = (
    revision: number,
    cashflow: CashflowState,
    operationId?: string,
  ) =>
    call(
      "save",
      revision,
      JSON.stringify({
        ...state,
        cashflow: {
          ...cashflow,
          operation: { id: "source-only", revision: revision + 1 },
        },
      }),
      valid,
      env.ORIGIN,
      operationId,
    );
  expect((await save(before.revision, approval)).status).toBe(200);
  const stored = await current();
  const link = approval.link;
  if (!link) throw Error();
  expect(link).not.toHaveProperty("planId");
  expect(
    (await save(stored.revision, approval, crypto.randomUUID())).status,
  ).toBe(400);
  expect(
    (
      await save(stored.revision, {
        ...approval,
        link: {
          ...link,
          stops: [{ month: "2099-01", ruleIds: ["synthetic"], singleIds: [] }],
        },
      })
    ).status,
  ).toBe(400);
  expect(await current()).toEqual(stored);
  expect(
    (await call("restore", stored.revision, String(before.revision))).status,
  ).toBe(200);
});

it("keeps only an opted-in confirmed copy and makes no automatic retry", async () => {
  const items = new Map<string, string>();
  const storage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => items.set(k, v),
    removeItem: (k: string) => items.delete(k),
  } as unknown as Storage;
  const copy = {
    current: {
      payload: raw,
      revision: 2,
      history: [1],
      savedAt: "2026-12-10T00:00:00.000Z",
    },
    syncedAt: new Date().toISOString(),
  };
  vi.stubGlobal("navigator", {
    locks: {
      request: async (_name: string, run: () => void) => {
        await Promise.resolve();
        run();
      },
    },
  });
  await remember(storage, copy, null);
  expect(readOffline(storage)).toBeNull();
  await forget(storage);
  await expect(remember(storage, copy, null, true)).rejects.toThrow();
  expect(readOffline(storage)).toBeNull();
  const selected = storage.getItem(invalidation);
  await remember(storage, copy, selected, true);
  await expect(
    remember(
      storage,
      { ...copy, current: { ...copy.current, revision: 1 } },
      selected,
    ),
  ).rejects.toThrow();
  expect(readOffline(storage)).toEqual(copy);
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(
    exchange(storage, { action: "save", revision: 2, body: raw }),
  ).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
  await expect(exchange(storage)).rejects.toThrow();
  expect(readOffline(storage)).toEqual(copy);
  await expect(exchange(storage)).rejects.toThrow();
  expect(items.has(key)).toBe(false);
});

it("does not revive a revoked copy after a lock or storage failure", async () => {
  const copy = {
    current: {
      payload: raw,
      revision: 3,
      history: [2, 1],
      savedAt: "2026-12-10T00:00:00.000Z",
    },
    syncedAt: "2026-12-10T01:00:00.000Z",
  };
  let lockFailure = false;
  vi.stubGlobal("navigator", {
    locks: {
      request: async (_name: string, run: () => void) => {
        await Promise.resolve();
        if (lockFailure) throw Error("lock");
        run();
      },
    },
  });
  for (const mode of ["lock", "remove", "both", "copy", "all"]) {
    const items = new Map([[key, JSON.stringify(copy)]]);
    lockFailure = mode === "lock" || mode === "both";
    let failed = true;
    function open() {
      return {
        getItem: (k: string) => items.get(k) ?? null,
        setItem(k: string, v: string) {
          if (failed && (mode === "all" || (mode === "copy" && k === key)))
            throw Error("write");
          items.set(k, v);
        },
        removeItem(k: string) {
          if (failed && mode !== "lock") throw Error("remove");
          items.delete(k);
        },
      } as unknown as Storage;
    }
    const storage = open();
    expect(readOffline(storage)).toEqual(copy);
    if (mode === "remove") await forget(storage);
    else await expect(forget(storage)).rejects.toThrow("副本を消去できません");
    if (mode === "all") expect(() => readOffline(storage)).toThrow();
    if (mode === "copy") expect(items.get(invalidation)).toBeTruthy();
    failed = false;
    lockFailure = false;
    // A fresh context has no in-memory guard. The durable generation must
    // suffice whenever the marker was writable.
    if (mode !== "all") expect(readOffline(open())).toBeNull();
    expect(readOffline(storage)).toBeNull();
    expect(items.get(key)).toBeFalsy();
    const generation = storage.getItem(invalidation);
    expect(generation).toBeTruthy();
    await expect(remember(storage, copy, null, true)).rejects.toThrow();
    await remember(storage, copy, generation);
    expect(readOffline(storage)).toBeNull();
    await remember(storage, copy, generation, true);
    expect(readOffline(open())).toEqual(copy);
    // A stale writer cannot turn its old copy into a valid one.
    const old = items.get(key);
    await forget(storage);
    items.set(key, old ?? "");
    expect(readOffline(open())).toBeNull();
  }
});

it("rejects an older Web writer and confirms a captured operation without replay", async () => {
  const base = await current();
  const payload = JSON.stringify({
    ...history,
    cashflow: {
      contractVersion: 1,
      repaymentPlans: [],
      operation: { id: "synthetic-operation", revision: base.revision + 1 },
    },
  });
  await call("save", base.revision, payload);
  const observed = await current();
  expect(observed).toMatchObject({ revision: base.revision + 1, payload });
  expect((await call("save", base.revision, payload)).status).toBe(409);
  expect((await call("save", observed.revision, raw)).status).toBe(400);
  expect(await current()).toEqual(observed);
  // Explicit whole-state restoration remains available for old history.
  expect(
    (await call("restore", observed.revision, String(base.revision))).status,
  ).toBe(200);
  expect(await current()).toMatchObject({
    revision: observed.revision + 1,
    payload: base.payload,
  });
});

it("rejects mutation of an upstream version and a new schedule that disagrees with its budget", async () => {
  const base = await current();
  const member = history.members.find(({ role }) => role === "self");
  if (!member) throw Error("合成対象者がありません。");
  const app = {
    ...history,
    budget: {
      ...history.budget,
      mode: "simple" as const,
      simpleMonthlyExpenseYen: 1500,
    },
  };
  const schedule = deriveScheduledBudget(
    app,
    member.id,
    "2027-01",
    new Map([["simple", "2027-01-08"]]),
    "budget",
    "v1",
  );
  const cashflow = {
    contractVersion: 1,
    repaymentPlans: [],
    schedules: [schedule],
  };
  const saveWith = (revision: number, data: typeof cashflow) =>
    call(
      "save",
      revision,
      JSON.stringify({
        ...app,
        cashflow: {
          ...data,
          operation: { id: "schedule-save", revision: revision + 1 },
        },
      }),
    );
  expect((await saveWith(base.revision, cashflow)).status).toBe(200);
  const before = await current();
  const changed = {
    ...schedule,
    entries: schedule.entries.map((entry) => ({
      ...entry,
      date: "2027-01-09",
      yen: entry.yen + 1,
    })),
  };
  expect(
    (await saveWith(before.revision, { ...cashflow, schedules: [changed] }))
      .status,
  ).toBe(400);
  expect(
    (
      await saveWith(before.revision, {
        ...cashflow,
        schedules: [{ ...changed, version: "v2" }],
      })
    ).status,
  ).toBe(400);
  expect(await current()).toEqual(before);
});

it("protects a linked NISA version, rejects invalid or stale writes and restores an old backup atomically", async () => {
  const existing = await current();
  const memberId = "member-self";
  const birthDate = "1992-02-05";
  const opening = { date: "2026-12-31", yen: 1000 };
  const original = reduceState(history, {
    type: "update-member-profile",
    memberId,
    birthDate,
  });
  const [s] = initialSavings(memberId);
  s.opening = { mode: "manual", ...opening };
  const zero = { marketYen: 0, bookYen: 0, boughtYen: 0, waitingYen: 0 };
  const plan: NisaCashPlan = {
    id: "synthetic-nisa",
    version: "v1",
    name: "合成NISA",
    memberId,
    birthDate,
    resident: true,
    cutoff: opening.date,
    targetMonth: "2027-02",
    ruleId: adultNisaRule2024.metadata.id,
    opening: {
      tsumitate: { ...zero, marketYen: 500, bookYen: 400 },
      growth: { ...zero },
    },
    rates: {
      annualReturnBasisPoints: 0,
      annualFeeBasisPoints: 0,
      annualInflationBasisPoints: 0,
    },
    orders: [
      {
        id: "buy",
        bucket: "tsumitate",
        kind: "buy",
        date: "2027-01-31",
        yen: 100,
        cadence: "once",
        timing: "end",
      },
    ],
  };
  const base = storeNisaPlan(emptyCashflow, plan);
  const save = (revision: number, data: CashflowState, scenario = s) =>
    call(
      "save",
      revision,
      JSON.stringify({
        ...original,
        savingsScenarios: [scenario],
        cashflow: {
          ...data,
          operation: { id: "nisa-" + String(revision), revision: revision + 1 },
        },
      }),
    );
  expect((await save(existing.revision, base)).status).toBe(200);
  const first = await current();
  const link = {
    memberId,
    opening,
    planId: plan.id,
    version: plan.version,
    offsets: [],
    noDebtConfirmed: true,
  };
  expect((await save(first.revision, { ...base, nisaLink: link })).status).toBe(
    200,
  );
  const approved = await current();
  expect((await save(first.revision, { ...base, nisaLink: link })).status).toBe(
    409,
  );
  expect((await save(approved.revision, base)).status).toBe(400);
  expect((await save(approved.revision, emptyCashflow)).status).toBe(400);
  expect(
    (
      await save(approved.revision, {
        ...base,
        nisaLink: link,
        nisaPlans: [{ ...plan, name: "同一版の置換" }],
      })
    ).status,
  ).toBe(400);
  const allocation = plan.orders[0];
  if (!allocation) throw Error("合成NISAの予定がありません。");
  const invalid = {
    ...plan,
    version: "v2",
    orders: [{ ...allocation, yen: 1_200_001 }],
  };
  expect(
    (
      await save(approved.revision, {
        ...base,
        nisaLink: link,
        nisaPlans: [plan, invalid],
      })
    ).status,
  ).toBe(400);
  const changed = {
    ...s,
    opening: { mode: "manual" as const, date: opening.date, yen: 1 },
  };
  expect(
    (await save(approved.revision, { ...base, nisaLink: link }, changed))
      .status,
  ).toBe(400);
  expect(await current()).toEqual(approved);
  expect(
    (await call("restore", approved.revision, String(existing.revision)))
      .status,
  ).toBe(200);
  expect((await current()).payload).toBe(existing.payload);
});
