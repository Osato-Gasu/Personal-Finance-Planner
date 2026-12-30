import { StorageRepository } from "../src/data/storage-repository";
import { appStateToLocalFirstDocument } from "../src/sync/local-first-projection";
import {
  computeDomainDiffs,
  mergeDocuments3Way,
} from "../src/app/web/local-first/merge-3way";
import {
  budgetRepresentativeOrigins,
  orderedBudgetItems,
} from "../src/domain/budget-ui";
import {
  emptyRepresentativeSlots,
  modelRows,
} from "../src/modules/initial-projection";
import { createInitialState } from "../src/domain/state";
import type { ExpenseItem } from "../src/domain/state";
import { calculateBudgetSummary } from "../src/domain/budget";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import worker, { type Env } from "../src/sync/worker";
import { businessState, limit, type Current } from "../src/sync/state";
import {
  establish,
  exchange,
  key,
  predatesSession,
  readOffline,
  remember,
  forget,
  invalidation,
  Revoked,
  SessionChanged,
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
    async batch(statements: { first<R>(): Promise<R | null> }[]) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results: Array<{ results: unknown[] }> = [];
        for (const stmt of statements) {
          const row = await stmt.first();
          results.push({ results: row === null ? [] : [row] });
        }
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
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
  contract?: "2",
) {
  return worker.fetch(
    new Request(env.ORIGIN + "/api/" + path, {
      headers: {
        "Cf-Access-Jwt-Assertion": token,
        Origin: origin,
        "If-Match": '"' + String(revision) + '"',
        "Content-Type": "application/json",
        ...(operationId ? { "X-Pfp-Operation-Id": operationId } : {}),
        ...(contract ? { "X-Pfp-Contract": contract } : {}),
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

it("lets only the session that made a request revoke the shared copy", async () => {
  vi.stubGlobal("navigator", {
    locks: {
      request: async (_name: string, run: () => void) => {
        await Promise.resolve();
        run();
      },
    },
  });
  const copy = {
    current: {
      payload: raw,
      revision: 2,
      history: [1],
      savedAt: "2026-12-10T00:00:00.000Z",
    },
    syncedAt: "2026-12-10T01:00:00.000Z",
  };
  const denials = [
    () => new Response("null", { status: 401 }),
    () => new Response("null", { status: 403 }),
    () => new Response("<html>", { headers: { "Content-Type": "text/html" } }),
  ];
  for (const denial of denials)
    for (const write of [
      undefined,
      { action: "save" as const, revision: 2, body: raw },
    ])
      for (const replaced of [true, false]) {
        const items = new Map<string, string>();
        // Each tab has its own Storage object over the same origin data.
        const open = () =>
          ({
            getItem: (k: string) => items.get(k) ?? null,
            setItem: (k: string, v: string) => items.set(k, v),
            removeItem: (k: string) => items.delete(k),
          }) as unknown as Storage;
        const tabA = open(),
          tabB = open();
        await remember(tabA, copy, null, true);
        let release!: (response: Response) => void;
        const held = new Promise<Response>((resolve) => {
          release = resolve;
        });
        vi.stubGlobal("fetch", () => held);
        const result = exchange(tabA, write).catch((e: unknown) => e);
        if (replaced) {
          await forget(tabB);
          await remember(tabB, copy, tabB.getItem(invalidation), true);
        }
        const generation = tabB.getItem(invalidation);
        release(denial());
        expect(await result).toBeInstanceOf(
          replaced ? SessionChanged : Revoked,
        );
        if (replaced) {
          expect(tabB.getItem(invalidation)).toBe(generation);
          expect(readOffline(tabB)).toEqual(copy);
        } else {
          expect(tabB.getItem(invalidation)).not.toBe(generation);
          expect(readOffline(tabB)).toBeNull();
        }
      }
});

it("ignores a denial requested between a revocation and the next sign-in", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: 1000 });
  try {
    vi.stubGlobal("navigator", {
      locks: {
        request: async (_name: string, run: () => void) => {
          await Promise.resolve();
          run();
        },
      },
    });
    const items = new Map<string, string>();
    const storage = {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => items.set(k, v),
      removeItem: (k: string) => items.delete(k),
    } as unknown as Storage;
    const request = () => {
      let release!: (response: Response) => void;
      const held = new Promise<Response>((resolve) => {
        release = resolve;
      });
      vi.stubGlobal("fetch", () => held);
      const result = exchange(storage).catch((e: unknown) => e);
      return () => {
        release(new Response("null", { status: 403 }));
        return result;
      };
    };
    // No session on record: every denial still erases.
    expect(predatesSession(storage, 1)).toBe(false);
    await forget(storage);
    expect(predatesSession(storage, 1)).toBe(false);
    const generation = items.get(invalidation) ?? null;
    // Signed out at 1000, denied request from 1500, sign-in confirmed by a
    // read from 2000 to 2500, denied request from 2200.
    vi.setSystemTime(1500);
    const before = request();
    vi.setSystemTime(2200);
    const during = request();
    vi.setSystemTime(2500);
    establish(storage, "another generation", 2000);
    expect(predatesSession(storage, 1500)).toBe(false);
    establish(storage, generation, 2000);
    expect(await before()).toBeInstanceOf(SessionChanged);
    expect(items.get(invalidation)).toBe(generation);
    expect(predatesSession(storage, 1500)).toBe(true);
    for (const startedAt of [2000, 2200, NaN, Infinity, -1, 0, 1.5])
      expect(predatesSession(storage, startedAt)).toBe(false);
    // A malformed record proves nothing either.
    const established = "pfp:private:confirmed:v1:established";
    const record = items.get(established) ?? "";
    for (const time of ["2000.5", "", "NaN", "synthetic"]) {
      items.set(established, time + "|" + (generation ?? ""));
      expect(predatesSession(storage, 1500)).toBe(false);
    }
    items.set(established, record);
    // Later reads of the same session do not move its start.
    vi.setSystemTime(3000);
    establish(storage, generation, 3000);
    expect(predatesSession(storage, 2500)).toBe(false);
    // A clock set back proves nothing.
    vi.setSystemTime(1900);
    expect(predatesSession(storage, 1500)).toBe(false);
    // The confirming read started before this request, so its late success
    // does not excuse the denial.
    vi.setSystemTime(3500);
    expect(await during()).toBeInstanceOf(Revoked);
    expect(items.get(invalidation)).not.toBe(generation);
    // A revoked session leaves no start time to the next generation.
    expect(predatesSession(storage, 1500)).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("erases the shared copy on a denial when the generation is unreadable", async () => {
  const items = new Map([[key, "synthetic"]]);
  let readable = false;
  const storage = {
    getItem(k: string) {
      if (!readable) throw Error("read");
      return items.get(k) ?? null;
    },
    setItem: (k: string, v: string) => items.set(k, v),
    removeItem: (k: string) => items.delete(k),
  } as unknown as Storage;
  vi.stubGlobal("fetch", () => {
    readable = true;
    return Promise.resolve(new Response("null", { status: 403 }));
  });
  await expect(exchange(storage)).rejects.toBeInstanceOf(Revoked);
  expect(items.has(key)).toBe(false);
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

it("preserves budget UI metadata through Worker save, diff, export and restore", async () => {
  db.exec("DELETE FROM app_state; DELETE FROM app_state_history;");
  const owner = await call("import", 0, JSON.stringify(createInitialState()));
  expect(owner.status).toBe(200);
  const base = await current();
  const empty = businessState(base.payload);
  const [representative] = modelRows(empty);
  if (!representative) throw new Error("Missing initial row");
  const state = reduceState(empty, {
    type: "add-budget-row",
    category: representative.category,
    item: { ...representative.item, origin: "actual" },
  });
  const categoryId = crypto.randomUUID();
  const id = crypto.randomUUID();
  const next = reduceState(state, {
    type: "add-budget-row",
    category: {
      id: categoryId,
      name: "通信費",
      description: "",
      shareMode: "inherit",
      active: true,
      sortOrder: state.budget.categories.length,
    },
    item: {
      id,
      categoryId,
      purpose: "通信費",
      scope: "shared",
      amountYen: 2500,
      kind: "living-expense",
      origin: "actual",
      active: true,
      cycleUnit: "month",
      cycleValue: 3,
      occurrencesPerCycle: 1,
      shareMode: "inherit",
      memo: "",
      source: { type: "manual" },
    },
    representative: "communications",
  });
  const saved = await call(
    "save",
    base.revision,
    JSON.stringify(next),
    valid,
    env.ORIGIN,
    undefined,
    "2",
  );
  expect(saved.status).toBe(200);
  const confirmed = await current();
  const before = businessState(confirmed.payload);
  expect(before.ui).toEqual(next.ui);
  expect(before.ui?.[`budgetOrigin-${id}`]).toEqual({
    categoryId,
    slot: "communications",
  });
  const order = orderedBudgetItems(before)
    .map((item) => item.id)
    .reverse();
  const reordered = reduceState(before, {
    type: "set-budget-order",
    ids: ["deleted-id", ...order, ...order],
  });
  const diffs = computeDomainDiffs(
    appStateToLocalFirstDocument(before),
    appStateToLocalFirstDocument(reordered),
  );
  expect(diffs.map(({ path }) => path)).toEqual(["ui.budgetOrder"]);
  const changed = await call(
    "diff",
    confirmed.revision,
    JSON.stringify({
      operationId: crypto.randomUUID(),
      baseRevision: confirmed.revision,
      diffs,
    }),
    valid,
    env.ORIGIN,
    undefined,
    "2",
  );
  expect(changed.status).toBe(200);
  const synced = businessState((await current()).payload);
  expect(synced.ui).toEqual(reordered.ui);
  expect(synced.budget).toEqual(before.budget);
  expect(orderedBudgetItems(synced).map((item) => item.id)).toEqual(order);

  const data = new Map<string, string>();
  const storage = new StorageRepository({
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  });
  const backup = storage.export(synced);
  const restored = storage.commitImport(storage.prepareImport(backup));
  expect(restored.ui).toEqual(reordered.ui);
  expect(restored.budget).toEqual(before.budget);
  expect(orderedBudgetItems(restored).map((item) => item.id)).toEqual(order);
});

it("round-trips mixed legacy expenses and an approved budget schedule through the Worker and standard backup", async () => {
  db.exec("DELETE FROM app_state; DELETE FROM app_state_history;");
  const legacy = createInitialState();
  const memberId = "member-self";
  const partner = legacy.members.find(({ role }) => role === "partner");
  if (!partner) throw new Error("Missing fixture partner");
  partner.active = true;
  const category = {
    id: "legacy-shared-category",
    name: "旧来の分類",
    description: "合成の共有設定",
    shareMode: "inherit",
    active: true,
    sortOrder: 0,
  } as const;
  legacy.budget.categories = [
    category,
    { ...category, id: "legacy-empty-category", sortOrder: 1 },
    {
      ...category,
      id: "legacy-disabled-category",
      active: false,
      sortOrder: 2,
    },
  ];
  const expense = (
    id: string,
    overrides: Partial<ExpenseItem>,
  ): ExpenseItem => ({
    id,
    categoryId: category.id,
    purpose: "同じ費目名",
    kind: "living-expense",
    scope: "shared",
    amountYen: 6000,
    cycleUnit: "month",
    cycleValue: 1,
    occurrencesPerCycle: 1,
    shareMode: "inherit",
    source: { type: "manual" },
    memo: "合成メモ",
    active: true,
    ...overrides,
  });
  legacy.budget.items = [
    expense("legacy-shared", {}),
    expense("legacy-self", { scope: "self", amountYen: 3000 }),
    expense("legacy-partner", { scope: "partner", amountYen: 4200 }),
    expense("legacy-zero", { amountYen: 0, origin: "actual" }),
    expense("legacy-blank", { amountYen: null, origin: "provisional" }),
    expense("legacy-day", { active: false, cycleUnit: "day", cycleValue: 4 }),
    expense("legacy-week", {
      active: false,
      cycleUnit: "week",
      occurrencesPerCycle: 2,
    }),
    expense("legacy-year", {
      archived: true,
      cycleUnit: "year",
      amountYen: 72000,
    }),
    expense("legacy-disabled", { categoryId: "legacy-disabled-category" }),
  ];
  const approved = deriveScheduledBudget(
    legacy,
    memberId,
    "2027-01",
    new Map([[category.id, "2027-01-08"]]),
    "legacy-budget-schedule",
    "approved",
  );
  expect(approved.entries).toEqual([
    { id: category.id, label: category.name, date: "2027-01-08", yen: 9000 },
  ]);
  const [scenario] = initialSavings(memberId);
  const opening = { date: "2026-12-31", yen: 50000 };
  scenario.opening = { ...opening, mode: "manual" };
  legacy.savingsScenarios = [scenario];
  legacy.cashflow = confirmSourceLink(
    legacy,
    scenario,
    opening,
    { ...emptyCashflow, schedules: [approved] },
    [approved],
    "2027-01-01",
  );
  const data = new Map<string, string>();
  const storage = new StorageRepository({
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  });
  const read = storage.prepareImport(JSON.stringify(legacy)).preview;
  expect(read.ui).toBeUndefined();
  expect(read.budget).toEqual(legacy.budget);
  expect(
    (
      await call(
        "import",
        0,
        JSON.stringify(read),
        valid,
        env.ORIGIN,
        undefined,
        "2",
      )
    ).status,
  ).toBe(200);
  const base = await current();
  const canonical = businessState(base.payload);
  const totals = (state: typeof legacy) => {
    const result = calculateBudgetSummary(state);
    return [
      result.householdExpenseYen,
      result.self.expenseYen,
      result.partner.expenseYen,
    ];
  };
  expect(totals(canonical)).toEqual([13200, 9000, 4200]);
  const id = crypto.randomUUID();
  const categoryId = crypto.randomUUID();
  const saved = reduceState(canonical, {
    type: "add-budget-row",
    category: { ...category, id: categoryId, name: "通信費", sortOrder: 3 },
    item: expense(id, {
      categoryId,
      purpose: "通信費",
      amountYen: 0,
      origin: "actual",
    }),
    representative: "communications",
  });
  if (!saved.cashflow) throw new Error("Missing fixture cashflow");
  saved.cashflow.operation = {
    id: "metadata-save",
    revision: base.revision + 1,
  };
  const savedReply = await call(
    "save",
    base.revision,
    JSON.stringify(saved),
    valid,
    env.ORIGIN,
    undefined,
    "2",
  );
  expect(savedReply.status, await savedReply.text()).toBe(200);
  const before = await current();
  const synced = businessState(before.payload);
  const order = orderedBudgetItems(synced)
    .map((item) => item.id)
    .reverse();
  const reordered = reduceState(synced, {
    type: "set-budget-order",
    ids: order,
  });
  const diffs = computeDomainDiffs(
    appStateToLocalFirstDocument(synced),
    appStateToLocalFirstDocument(reordered),
  );
  expect(diffs.map(({ path }) => path)).toEqual(["ui.budgetOrder"]);
  const reply = await call(
    "diff",
    before.revision,
    JSON.stringify({
      operationId: crypto.randomUUID(),
      baseRevision: before.revision,
      diffs,
    }),
    valid,
    env.ORIGIN,
    undefined,
    "2",
  );
  expect(reply.status, await reply.text()).toBe(200);
  const fetched = businessState((await current()).payload);
  storage.commitImport(storage.prepareImport(storage.export(fetched)));
  const restored = storage.load();
  if (!restored) throw new Error("Missing restored fixture");
  for (const state of [fetched, restored]) {
    expect(state.schemaVersion).toBe(legacy.schemaVersion);
    expect(state.budget.categories).toEqual(saved.budget.categories);
    expect(
      state.budget.categories.filter((category) => category.id !== categoryId),
    ).toEqual(read.budget.categories);
    expect(state.budget.items).toEqual(saved.budget.items);
    expect(state.budget.items.filter((item) => item.id !== id)).toEqual(
      read.budget.items,
    );
    expect(state.ui).toEqual({
      [`budgetOrigin-${id}`]: { categoryId, slot: "communications" },
      budgetOrder: order,
    });
    expect(orderedBudgetItems(state).map((item) => item.id)).toEqual(order);
    expect(totals(state)).toEqual(totals(canonical));
    expect(state.cashflow).toEqual(saved.cashflow);
    expect(state.cashflow?.schedules).toEqual([approved]);
    expect(state.cashflow?.link).toEqual(legacy.cashflow.link);
  }
});

it("uses Q3 provenance only with a matching, unambiguous Id pair", () => {
  const initial = createInitialState();
  expect(modelRows(initial).map(({ item }) => item.amountYen)).toEqual([
    60000, 30000, 20000, 20000,
  ]);
  expect(emptyRepresentativeSlots(initial)).toEqual([
    "communications",
    "supplies",
  ]);
  const categoryId = "initial-category-4";
  const [sample] = modelRows(initial);
  if (!sample) throw new Error("Missing initial row");
  const category = { ...sample.category, id: categoryId, name: "通信費" };
  const id = crypto.randomUUID();
  const item = {
    ...sample.item,
    id,
    categoryId,
    purpose: "通信費",
    amountYen: 0,
    origin: "actual" as const,
  };
  const first = reduceState(initial, {
    type: "add-budget-row",
    category,
    item,
    representative: "communications",
  });
  expect(budgetRepresentativeOrigins(first)).toEqual([
    { categoryId, slot: "communications" },
  ]);
  expect(modelRows(first)).toHaveLength(4);
  expect(emptyRepresentativeSlots(first)).toEqual(["supplies"]);

  const secondId = crypto.randomUUID();
  const secondCategoryId = "initial-category-5";
  const second = reduceState(initial, {
    type: "add-budget-row",
    category: { ...category, id: secondCategoryId, name: "日用品" },
    item: {
      ...item,
      id: secondId,
      categoryId: secondCategoryId,
      purpose: "日用品",
    },
    representative: "supplies",
  });
  const merge = mergeDocuments3Way(
    appStateToLocalFirstDocument(initial),
    appStateToLocalFirstDocument(first),
    appStateToLocalFirstDocument(second),
  );
  expect(merge.conflicts).toEqual([]);
  expect(merge.merged.ui).toEqual({ ...second.ui, ...first.ui });
  for (const invalid of [
    undefined,
    {
      [`budgetOrigin-${id}`]: {
        categoryId: "other",
        slot: "communications" as const,
      },
    },
    {
      [`budgetOrigin-${secondId}`]: {
        categoryId,
        slot: "communications" as const,
      },
    },
  ]) {
    const legacy = { ...first };
    if (invalid) legacy.ui = invalid;
    else delete legacy.ui;
    const read = businessState(JSON.stringify(legacy));
    expect(modelRows(read)).toEqual([]);
    expect(read.budget).toEqual(first.budget);
  }
  const extra = reduceState(first, {
    type: "add-expense",
    item: { ...item, id: secondId },
  });
  expect(modelRows(extra)).toEqual([]);
  const collision = reduceState(initial, {
    type: "add-budget-row",
    category: sample.category,
    item: { ...item, categoryId: sample.category.id, id: "initial-expense-1" },
  });
  expect(modelRows(collision)).toHaveLength(3);
  expect(
    modelRows(collision).some(({ item }) => item.id === "initial-expense-1"),
  ).toBe(false);
});
