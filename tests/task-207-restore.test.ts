import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import {
  changeActual,
  readLegacyActuals,
  type SavingsActuals,
} from "../src/domain/savings-actuals";
import { emptyMonthEnd, changeMonthEnd } from "../src/domain/month-end";
import { savingsFor, type AppState } from "../src/domain/state";
import { businessState, limit, type Current } from "../src/sync/state";
import worker, { type Env } from "../src/sync/worker";
import { syntheticHistory } from "./fixtures/migration";

const owner = "member-self";
const partner = "member-partner";
const january = "2026-01";
const february = "2026-02";
const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8");
const schema = read("../worker/schema.sql");

let db = new DatabaseSync(":memory:");
let beforeWrite: (() => void) | undefined;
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
          if (sql.startsWith("UPDATE app_state")) {
            const run = beforeWrite;
            beforeWrite = undefined;
            run?.();
          }
          return Promise.resolve((query.get(...values) ?? null) as T | null);
        },
      };
    },
    async batch(statements: { first<R>(): Promise<R | null> }[]) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results: { results: unknown[] }[] = [];
        for (const statement of statements) {
          const row = await statement.first();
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
const token = await new SignJWT({ email: env.OWNER_EMAIL, type: "app" })
  .setProtectedHeader({ alg: "RS256", kid: "synthetic" })
  .setSubject("synthetic")
  .setIssuedAt()
  .setExpirationTime("5m")
  .setAudience(env.AUDIENCE)
  .setIssuer(env.ISSUER)
  .sign(pair.privateKey);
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
beforeEach(() => {
  beforeWrite = undefined;
  db.close();
  db = new DatabaseSync(":memory:");
  db.exec(schema);
});

const headers = {
  "Cf-Access-Jwt-Assertion": token,
  Origin: env.ORIGIN,
  "Content-Type": "application/json",
};
const post = async (path: string, revision: number, body: string) =>
  (
    await worker.fetch(
      new Request(env.ORIGIN + "/api/" + path, {
        method: "POST",
        headers: { ...headers, "If-Match": `"${String(revision)}"` },
        body,
      }),
      env,
    )
  ).status;
const edit = (
  revision: number,
  month: string,
  value: number | null,
  operationId = crypto.randomUUID(),
) =>
  post(
    "diff",
    revision,
    JSON.stringify({
      operationId,
      baseRevision: revision,
      diffs: [
        {
          domain: "savings",
          layer: "assumptions",
          path: `assumptions.savingsSim.actual:${owner}:${month}`,
          op: "set",
          value,
        },
      ],
    }),
  );
async function saved() {
  const response = await worker.fetch(
    new Request(env.ORIGIN + "/api/state", { headers }),
    env,
  );
  const { revision, payload } = (await response.json()) as Current;
  return { revision, payload, state: businessState(payload) };
}
interface Held {
  memberId: string;
  month: string;
  reason: string;
}
// The table is absent before TASK-207. Then the control has no record to give.
function held(source = db): Held[] {
  const table = source
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE name='savings_processed_months'",
    )
    .get();
  if (!table) return [];
  return source
    .prepare(
      "SELECT memberId, month, reason FROM savings_processed_months ORDER BY memberId, month",
    )
    .all()
    .map((row) => ({ ...row }) as unknown as Held);
}
const convert = (state: AppState, memberId = owner) =>
  readLegacyActuals(state, memberId, held());
const actualOf = (state: AppState, memberId = owner) =>
  state.savingsActuals?.find((r) => r.memberId === memberId);
const all = () => ({
  state: db.prepare("SELECT * FROM app_state").all(),
  history: db.prepare("SELECT * FROM app_state_history").all(),
  held: held(),
});

/** Store versions as an older application did, the last one as current. */
function versions(...states: (AppState | string)[]) {
  for (const [i, state] of states.entries()) {
    const payload = typeof state === "string" ? state : JSON.stringify(state);
    if (i === 0)
      db.prepare("INSERT INTO app_state VALUES(1,1,10,?,'2026-12-01')").run(
        payload,
      );
    else
      db.prepare(
        "UPDATE app_state SET payload=?, revision=revision+1 WHERE id=1",
      ).run(payload);
  }
}
function withActuals(state: AppState, ...actuals: SavingsActuals[]) {
  return { ...state, savingsActuals: actuals };
}
function legacy(yen: number | null = 135, confirmed = true) {
  const state = syntheticHistory();
  const row = state.monthEnds?.[0];
  const active = row?.revisions.find((r) => r.id === row.activeId);
  if (!active) throw Error();
  active.values.cash = { ...active.values.cash, yen, confirmed };
  return state;
}
const without = (state: AppState, memberId: string) => ({
  ...state,
  members: state.members.filter((m) => m.id !== memberId),
  incomeTargets: state.incomeTargets.filter((t) => t.memberId !== memberId),
  budgetIncomePolicies: state.budgetIncomePolicies.filter(
    (p) =>
      state.incomeTargets.find((t) => t.id === p.targetId)?.memberId !==
      memberId,
  ),
});
/** Another person under the same name, role and position. */
const swapped = (state: AppState, from: string, to: string) =>
  JSON.parse(
    JSON.stringify(state).replaceAll(`"${from}"`, `"${to}"`),
  ) as AppState;

it.each([246, 0])(
  "TASK-207 control 1: a legacy restore keeps the entered %i yen",
  async (yen) => {
    expect(await post("import", 0, JSON.stringify(legacy()))).toBe(200);
    expect(await edit(1, january, yen)).toBe(200);
    expect(await post("restore", 2, "1")).toBe(200);
    const { state } = await saved();
    const result = convert(state);
    console.log(
      `TASK-207 control entered=${String(yen)} kept=${String(actualOf(state)?.months[january])} eligible=${String(result.eligible)} converted=${String(actualOf(result.next)?.months[january])}`,
    );
    expect(result.eligible).toBe(0);
    expect(result.next).toBe(state);
    expect(actualOf(state)?.months).toEqual({ [january]: yen });
    expect(state.monthEnds).toEqual(legacy().monthEnds);
  },
);

it("TASK-207 control 2: a legacy restore keeps a cleared month cleared", async () => {
  expect(await post("import", 0, JSON.stringify(legacy()))).toBe(200);
  expect(await edit(1, january, 246)).toBe(200);
  expect(await edit(2, january, null)).toBe(200);
  expect(await post("restore", 3, "1")).toBe(200);
  const { state } = await saved();
  expect(actualOf(state)).toEqual({
    memberId: owner,
    months: {},
    cleared: { [january]: true },
  });
  expect(convert(state).eligible).toBe(0);
});

it("TASK-207 control 3: actuals of an absent member never stop or enter a restore", async () => {
  const old = swapped(legacy(), partner, "partner-2");
  versions(
    old,
    withActuals(
      legacy(),
      { memberId: owner, months: { [january]: 246 }, cleared: {} },
      {
        memberId: partner,
        months: { [january]: 77 },
        cleared: { [february]: true },
      },
    ),
  );
  expect(await post("restore", 2, "1")).toBe(200);
  const { state, payload } = await saved();
  expect(state.savingsActuals).toEqual([
    { memberId: owner, months: { [january]: 246 }, cleared: {} },
  ]);
  expect(payload).not.toContain(`"${partner}"`);
  expect(held()).toEqual([
    { memberId: partner, month: january, reason: "member-absent" },
    { memberId: partner, month: february, reason: "member-absent" },
  ]);
});

// Restored version x current month x identity, through the real restore.
type Cell = number | null | undefined;
const oldForms: [string, () => AppState, number][] = [
  ["confirmed 135", () => legacy(), 1],
  ["confirmed 0", () => legacy(0), 1],
  ["unconfirmed", () => legacy(135, false), 0],
  ["unknown", () => legacy(null, false), 0],
  ["no history", () => ({ ...legacy(), monthEnds: [] }), 0],
];
const explicit: [string, Cell][] = [
  ["no key", undefined],
  ["value", 88],
  ["zero", 0],
  ["cleared", null],
  ["another month only", undefined],
];
const currents: [string, Cell, boolean][] = [
  ["not entered", undefined, false],
  ["value", 246, false],
  ["zero", 0, false],
  ["cleared", null, false],
  ["processed only", undefined, true],
];
const cell = (state: AppState, memberId: string, value: Cell) =>
  value === undefined ? state : changeActual(state, memberId, january, value);
const cellOf = (state: AppState, memberId: string): Cell => {
  const actual = actualOf(state, memberId);
  return actual?.cleared[january] ? null : actual?.months[january];
};
it("TASK-207 follows the priority for every restored, current and identity case", async () => {
  let accepted = 0;
  const hold = (memberId: string) =>
    db
      .prepare(
        "INSERT OR IGNORE INTO savings_processed_months VALUES (?, ?, 'member-absent')",
      )
      .run(memberId, january);
  for (const [oldName, make, convertible] of oldForms)
    for (const [explicitName, given] of explicit)
      for (const [currentName, entered, processedOnly] of currents)
        for (const identity of ["same", "absent", "replaced"] as const) {
          db.close();
          db = new DatabaseSync(":memory:");
          db.exec(schema);
          const name = [oldName, explicitName, currentName, identity].join("/");
          // "same" is the owner. The others put the partner on the current side.
          const target = identity === "same" ? owner : partner;
          const base = make();
          const source =
            identity === "same"
              ? base
              : identity === "absent"
                ? without(base, partner)
                : swapped(base, partner, "partner-2");
          let old = cell(
            source,
            identity === "replaced" ? "partner-2" : owner,
            given,
          );
          if (explicitName === "another month only")
            old = changeActual(old, owner, february, 11);
          let current = cell(legacy(), target, entered);
          // Another month and another record beside the one under test.
          current = changeActual(current, target, "2026-03", 33);
          versions(old, current);
          if (processedOnly) hold(target);
          expect(await post("restore", 2, "1"), name).toBe(200);
          const { state } = await saved();
          expect(state.monthEnds, name).toEqual(old.monthEnds);
          expect(state.members, name).toEqual(old.members);
          const ownerCell =
            identity === "same"
              ? given === undefined
                ? entered
                : given
              : identity === "absent"
                ? given
                : undefined;
          expect(cellOf(state, owner), name).toBe(ownerCell);
          if (identity === "same")
            expect(actualOf(state)?.months["2026-03"], name).toBe(33);
          else {
            expect(actualOf(state, partner), name).toBeUndefined();
            expect(
              held()
                .filter((r) => r.memberId === partner)
                .map((r) => r.month),
              name,
            ).toEqual(
              entered !== undefined || processedOnly
                ? [january, "2026-03"]
                : ["2026-03"],
            );
          }
          if (identity === "replaced")
            expect(cellOf(state, "partner-2"), name).toBe(given);
          if (explicitName === "another month only")
            expect(actualOf(state)?.months[february], name).toBe(11);
          const blocked =
            ownerCell !== undefined || (identity === "same" && processedOnly);
          const result = convert(state);
          expect(result.eligible, name).toBe(blocked ? 0 : convertible);
          expect(convert(result.next).eligible, name).toBe(0);
          accepted++;
        }
  console.log(`TASK-207 matrix accepted=${String(accepted)}`);
  expect(accepted).toBe(375);
});

it("TASK-207 refuses damaged versions, merged or not, and changes nothing", async () => {
  const both = withActuals(legacy(), {
    memberId: owner,
    months: { [january]: 1 },
    cleared: { [january]: true },
  });
  const badMonth = withActuals(legacy(), {
    memberId: owner,
    months: { "2026-13": 1 },
    cleared: {},
  });
  const stranger = withActuals(legacy(), {
    memberId: "nobody",
    months: { [january]: 1 },
    cleared: {},
  });
  const twice = legacy();
  twice.monthEnds?.push(...structuredClone(twice.monthEnds));
  const foreign = legacy();
  for (const row of foreign.monthEnds ?? []) row.memberId = partner;
  let refused = 0;
  for (const damaged of [both, badMonth, stranger, twice, foreign])
    for (const current of [
      legacy(),
      changeActual(legacy(), owner, february, 5),
    ]) {
      db.close();
      db = new DatabaseSync(":memory:");
      db.exec(schema);
      versions(damaged, current);
      const before = all();
      expect(await post("restore", 2, "1")).toBe(400);
      expect(all()).toEqual(before);
      refused++;
    }
  console.log(`TASK-207 damaged refused=${String(refused)}`);
});

it("TASK-207 keeps a processed month out of conversion while its member is away and back", async () => {
  // The owner is replaced by another person of the same name and role.
  const old = legacy();
  const other = swapped({ ...legacy(), monthEnds: [] }, owner, "owner-2");
  versions(old, other, changeActual(old, owner, january, 246));
  expect(await post("restore", 3, "2")).toBe(200);
  const away = await saved();
  expect(away.state.savingsActuals).toBeUndefined();
  expect(held()).toEqual([
    { memberId: owner, month: january, reason: "member-absent" },
  ]);
  expect(convert(away.state, "owner-2").eligible).toBe(0);
  expect(await post("restore", 4, "1")).toBe(200);
  const back = await saved();
  // The fact alone never makes an actual.
  expect(back.state.savingsActuals).toBeUndefined();
  expect(convert(back.state)).toMatchObject({ eligible: 0, total: 1 });
  expect(await post("restore", 5, "2")).toBe(200);
  expect(await post("restore", 6, "1")).toBe(200);
  expect(held()).toHaveLength(1);
  expect(convert((await saved()).state).eligible).toBe(0);
  // An explicit version and an ordinary edit still work.
  expect(await post("restore", 7, "3")).toBe(200);
  expect(actualOf((await saved()).state)?.months).toEqual({ [january]: 246 });
  expect(await edit(8, january, null)).toBe(200);
  expect(await edit(9, january, 9)).toBe(200);
  expect(await edit(10, january, null)).toBe(200);
  expect(await post("restore", 11, "1")).toBe(200);
  const last = await saved();
  expect(actualOf(last.state)?.cleared).toEqual({ [january]: true });
  expect(convert(last.state).eligible).toBe(0);
});

it("TASK-207 keeps processed months beyond the history limit and a restart", async () => {
  const old = legacy();
  const other = swapped({ ...legacy(), monthEnds: [] }, owner, "owner-2");
  versions(old, other, changeActual(old, owner, january, 246));
  expect(await post("restore", 3, "2")).toBe(200);
  for (let revision = 4; revision < 40; revision++)
    expect(
      await post(
        "save",
        revision,
        JSON.stringify(other) + " ".repeat(revision % 2),
      ),
    ).toBe(200);
  expect(
    db.prepare("SELECT MIN(revision) AS oldest FROM app_state_history").get(),
  ).toEqual({ oldest: 10 });
  // Reopen the database from its bytes.
  const copy = new DatabaseSync(":memory:");
  copy.exec(schema);
  for (const table of [
    "app_state",
    "app_state_history",
    "savings_processed_months",
  ])
    for (const row of db.prepare(`SELECT * FROM ${table}`).all())
      copy
        .prepare(
          `INSERT INTO ${table} VALUES (${Object.keys(row).fill("?").join(",")})`,
        )
        .run(...Object.values(row));
  db.close();
  db = copy;
  expect(held()).toHaveLength(1);
  expect(readLegacyActuals(old, owner, held()).eligible).toBe(0);
  expect(readLegacyActuals(old, owner, []).eligible).toBe(1);
});

it("TASK-207 converts an untouched valid month once and never again", () => {
  const first = convert(legacy());
  expect(first.eligible).toBe(1);
  expect(actualOf(first.next)?.months).toEqual({ [january]: 135 });
  expect(convert(first.next)).toMatchObject({ eligible: 0, next: first.next });
  // Only the same person and month are kept out.
  const row = { memberId: owner, month: january };
  for (const [processed, eligible] of [
    [[row], 0],
    [[{ ...row, memberId: partner }], 1],
    [[{ ...row, month: february }], 1],
  ] as const)
    expect(readLegacyActuals(legacy(), owner, processed).eligible).toBe(
      eligible,
    );
  // A failed lookup is not an empty one.
  for (const failed of [null, undefined, {}, [{}], [{ ...row, month: "x" }]])
    expect(() => readLegacyActuals(legacy(), owner, failed as [])).toThrow(
      "処理済み",
    );
});

it("TASK-207 keeps other months, an inactive member, balances and forecasts as restored", async () => {
  const old = legacy();
  const values = emptyMonthEnd();
  values.cash = { yen: 500, source: "合成", confirmed: true };
  old.monthEnds = changeMonthEnd(old.monthEnds ?? [], owner, {
    memberId: owner,
    month: february,
    expectedActiveId: null,
    values,
    finalization: { id: "feb", reason: "合成", at: "2026-03-01T00:00:00.000Z" },
  });
  for (const member of old.members)
    if (member.id === partner) member.active = false;
  const [scenario] = savingsFor(old);
  scenario.opening = { mode: "manual", date: "2026-01-31", yen: 7 };
  old.savingsScenarios = [scenario];
  const current = withActuals(
    legacy(),
    { memberId: owner, months: { [january]: 246 }, cleared: {} },
    { memberId: partner, months: { [january]: 5 }, cleared: {} },
  );
  versions(old, current);
  expect(await post("restore", 2, "1")).toBe(200);
  const { state } = await saved();
  expect({ ...state, savingsActuals: undefined }).toEqual({
    ...old,
    savingsActuals: undefined,
  });
  expect(state.savingsActuals).toEqual(current.savingsActuals);
  // The untouched February is still a candidate; January is not.
  const result = convert(state);
  expect(result.eligible).toBe(1);
  expect(actualOf(result.next)?.months).toEqual({
    [january]: 246,
    [february]: 500,
  });
  expect(held()).toEqual([]);
});

it("TASK-207 commits the state, history and processed months together or not at all", async () => {
  const old = swapped({ ...legacy(), monthEnds: [] }, owner, "owner-2");
  versions(old, changeActual(legacy(), owner, january, 246));
  const before = all();
  for (const table of ["app_state_history", "savings_processed_months"]) {
    db.exec(
      `CREATE TRIGGER fail BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'test'); END;`,
    );
    expect(await post("restore", 2, "1")).toBe(503);
    db.exec("DROP TRIGGER fail");
    expect(all()).toEqual(before);
  }
  // Another device commits the same month between the read and the write.
  beforeWrite = () => {
    db.prepare(
      "UPDATE app_state SET payload=?, revision=revision+1 WHERE id=1",
    ).run(JSON.stringify(changeActual(legacy(), owner, january, 300)));
  };
  expect(await post("restore", 2, "1")).toBe(409);
  const raced = await saved();
  expect(raced.revision).toBe(3);
  expect(actualOf(raced.state)?.months).toEqual({ [january]: 300 });
  expect(held()).toEqual([]);
  // The answer is lost: the same request again changes nothing.
  expect(await post("restore", 3, "1")).toBe(200);
  const done = all();
  expect(done.held).toHaveLength(1);
  expect(await post("restore", 3, "1")).toBe(409);
  expect(all()).toEqual(done);
});

it("TASK-207 refuses a restore without the storage for processed months", async () => {
  versions(legacy(), changeActual(legacy(), owner, january, 246));
  db.exec(
    "DROP TRIGGER keep_savings_processed; DROP TABLE savings_processed_months",
  );
  const before = all();
  expect(await post("restore", 2, "1")).toBe(400);
  expect(all()).toEqual(before);
  // Everything else is unaffected.
  expect(await edit(2, january, 247)).toBe(200);
});

it("TASK-207 records months that an older Worker drops, and no client can remove them", async () => {
  // The Worker before this change writes the old payload as it is.
  versions(legacy(), changeActual(legacy(), owner, january, 246), legacy());
  expect(held()).toEqual([
    { memberId: owner, month: january, reason: "key-missing" },
  ]);
  const stale = await saved();
  expect(convert(stale.state).eligible).toBe(0);
  const facts = held();
  // A stale full save cannot bring its own actuals; other writes keep facts.
  expect(
    await post(
      "save",
      3,
      JSON.stringify(changeActual(legacy(), owner, january, 1)),
    ),
  ).toBe(409);
  expect(await post("save", 3, stale.payload)).toBe(200);
  expect(await edit(4, february, 1)).toBe(200);
  expect(await post("save", 3, stale.payload)).toBe(409);
  expect(held()).toEqual(facts);
  // The first import never replaces a stored book.
  expect(await post("import", 0, stale.payload)).toBe(409);
  expect(held()).toEqual(facts);
});

it("TASK-207 keeps books apart although member ids are the same", async () => {
  const first = db;
  versions(
    swapped({ ...legacy(), monthEnds: [] }, owner, "owner-2"),
    changeActual(legacy(), owner, january, 246),
  );
  expect(await post("restore", 2, "1")).toBe(200);
  expect(held()).toHaveLength(1);
  db = new DatabaseSync(":memory:");
  db.exec(schema);
  expect(await post("import", 0, JSON.stringify(legacy()))).toBe(200);
  const { state, payload } = await saved();
  expect(payload).toBe(JSON.stringify(legacy()));
  expect(held()).toEqual([]);
  expect(convert(state).eligible).toBe(1);
  first.close();
});

it("TASK-207 refuses a merge beyond the size limit without a change", async () => {
  const size = (state: AppState) =>
    new TextEncoder().encode(JSON.stringify(state)).length;
  const old = legacy();
  const revision = old.monthEnds?.[0]?.revisions[1];
  if (!revision) throw Error();
  revision.reason += "x".repeat(limit - size(old));
  expect(size(old)).toBe(limit);
  versions(old, changeActual(legacy(), owner, january, 246));
  const before = all();
  expect(await post("restore", 2, "1")).toBe(400);
  expect(all()).toEqual(before);
});

it("TASK-207 migration starts from the stored versions and can run again", () => {
  const migration = read(
    "../worker/migrations/20261225-savings-processed-months.sql",
  );
  const objects = (source: DatabaseSync) =>
    source
      .prepare(
        "SELECT name, sql FROM sqlite_master WHERE name LIKE '%savings_processed%' AND sql IS NOT NULL ORDER BY name",
      )
      .all();
  const fresh = objects(db);
  expect(fresh).toHaveLength(2);
  db.exec(
    "DROP TRIGGER keep_savings_processed; DROP TABLE savings_processed_months",
  );
  versions(
    changeActual(
      changeActual(legacy(), owner, january, 246),
      owner,
      "2026-03",
      3,
    ),
    withActuals(legacy(), {
      memberId: partner,
      months: {},
      cleared: { [february]: true },
    }),
    changeActual(without(legacy(), partner), owner, "2026-03", 4),
  );
  const before = db.prepare("SELECT * FROM app_state").all();
  db.exec(migration);
  const expected = [
    { memberId: partner, month: february, reason: "member-absent" },
    { memberId: owner, month: january, reason: "key-missing" },
  ];
  expect(held()).toEqual(expected);
  db.exec(migration);
  expect(held()).toEqual(expected);
  expect(objects(db)).toEqual(fresh);
  expect(db.prepare("SELECT * FROM app_state").all()).toEqual(before);
});
