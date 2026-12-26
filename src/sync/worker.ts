import {
  preserveCurrentMonths,
  preservesPlanHistory,
} from "../domain/savings-actuals";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { businessState, limit, validOperationId } from "./state";
import {
  applyDomainDiffsToAppState,
  DIFF_PAYLOAD_LIMIT,
  parseAndValidateDiffRequest,
  type TombstoneEntry,
} from "./diff-api";
import { appStateToLocalFirstDocument } from "./local-first-projection";
import { latestRepaymentPlans, projectRepayment } from "../domain/cashflow";
import {
  assertRepaymentBridge,
  linkedPlan,
  validateCurrentSchedules,
  validateSavingsLinkChange,
  validateSourceSwitch,
} from "../domain/cashflow-projection";
import { jstDate } from "../domain/month-end";
import { verifySourceBasis } from "../domain/cashflow-sources";
import { resolveStart } from "../domain/savings-import";
import { projectNisaCash } from "../domain/nisa-cashflow";
import {
  readBurdenRatio,
  sameBurdenRatio,
  type AppState,
} from "../domain/state";
import { withoutSinglePayments } from "../domain/take-home-bonus-insurance";
import {
  validateNisaLink,
  verifyNisaMember,
} from "../domain/cashflow-nisa-projection";

interface Statement {
  bind(...args: (string | number)[]): Statement;
  first<T>(): Promise<T | null>;
}
export interface Env {
  DB: {
    prepare(sql: string): Statement;
    batch(statements: Statement[]): Promise<Array<{ results: unknown[] }>>;
  };
  ASSETS: { fetch(request: Request): Promise<Response> };
  ORIGIN: string;
  ISSUER: string;
  AUDIENCE: string;
  OWNER_EMAIL: string;
}
const keys = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
async function allowed(request: Request, env: Env) {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (
    !token ||
    !env.AUDIENCE ||
    !env.OWNER_EMAIL ||
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ISSUER)
  )
    return false;
  let jwks = keys.get(env.ISSUER);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(env.ISSUER + "/cdn-cgi/access/certs"));
    keys.set(env.ISSUER, jwks);
  }
  const { payload } = await jwtVerify(token, jwks, {
    issuer: env.ISSUER,
    audience: env.AUDIENCE,
    algorithms: ["RS256"],
    requiredClaims: ["exp", "iat", "sub", "email"],
  });
  return (
    payload.type === "app" &&
    payload.email === env.OWNER_EMAIL &&
    typeof payload.sub === "string" &&
    payload.sub.length > 0 &&
    typeof payload.iat === "number" &&
    payload.iat <= Date.now() / 1000
  );
}
function reply(status: number, data: unknown = null) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

type CanonicalRow = {
  revision: number;
  payload: string;
  savedAt: string;
  history: string;
  tombstones: string;
};

/**
 * A restored version or an import brings no single-bonus confirmation
 * (TASK-191). Null when there is none, so that the stored bytes stay as they are.
 */
function withoutConfirmations(payload: string): string | null {
  // Not validated here: the caller validates what it is going to store.
  const state = JSON.parse(payload) as AppState;
  if (!Array.isArray(state.takeHomePlans)) return null;
  const next = withoutSinglePayments(state);
  return next === state ? null : JSON.stringify(next);
}

async function readCanonicalState(db: Env["DB"]) {
  const row = await db
    .prepare(
      `SELECT revision, payload, savedAt,
        (SELECT json_group_array(revision) FROM (SELECT revision FROM app_state_history ORDER BY revision DESC)) AS history,
        (SELECT json_group_array(json_object('collection', collection, 'rowId', rowId, 'deletedAt', deletedAt)) FROM local_first_tombstones) AS tombstones
       FROM app_state WHERE id=1`,
    )
    .first<CanonicalRow>();
  if (!row) return null;
  const [savedAt, stamp, operation] = row.savedAt.split("|");
  const extended = stamp === "contract2";
  const stampedOpId = extended ? operation : stamp;
  return {
    extended,
    revision: row.revision,
    payload: row.payload,
    savedAt,
    stampedOpId: validOperationId(stampedOpId) ? stampedOpId : undefined,
    history: JSON.parse(row.history) as number[],
    tombstones: JSON.parse(row.tombstones) as TombstoneEntry[],
  };
}

function normalizeRatioPayload(payload: string, state: AppState) {
  const raw = JSON.parse(payload) as AppState;
  const budget = raw.budget;
  if (
    Object.hasOwn(budget, "burdenRatioBps") &&
    Object.hasOwn(budget, "simpleMonthlyExpenseEdited") &&
    !Object.hasOwn(budget, "globalSelfShareBasisPoints") &&
    !Object.hasOwn(budget, "selfSharePercent")
  )
    return payload;
  raw.budget = state.budget;
  return JSON.stringify(raw);
}

function usesExtendedRecords(state: AppState) {
  return (
    state.budget.burdenRatioAdopted ||
    state.budget.items.some(
      (item) =>
        item.origin !== undefined ||
        item.archived !== undefined ||
        item.selfSharePercent !== undefined,
    ) ||
    state.payrollPlans.some(
      (plan) => plan.origin !== undefined || plan.archived !== undefined,
    )
  );
}

// Never let an old snapshot silently reintroduce or erase archived records.
function preservesArchive(previous: AppState, next: AppState) {
  const retained = <T extends { id: string; archived?: boolean }>(
    before: T[],
    after: T[],
  ) => {
    const byId = new Map(after.map((row) => [row.id, row]));
    return before.every(
      (row) =>
        !row.archived ||
        JSON.stringify(row) === JSON.stringify(byId.get(row.id)),
    );
  };
  return (
    retained(previous.budget.items, next.budget.items) &&
    retained(previous.payrollPlans, next.payrollPlans)
  );
}

function validateStateTransition(
  previous: AppState,
  incoming: AppState,
): boolean {
  if (previous.cashflow && !incoming.cashflow) return false;
  if (
    previous.cashflow?.nisaPlans !== undefined &&
    incoming.cashflow?.nisaPlans === undefined
  )
    return false;
  if (previous.cashflow?.nisaLink && incoming.cashflow?.nisaLink === undefined)
    return false;
  if (!incoming.cashflow) return true;
  if (
    previous.cashflow?.nisaPlans?.some(
      (old) =>
        !incoming.cashflow?.nisaPlans?.some((plan) => plan.id === old.id),
    )
  )
    return false;
  for (const plan of incoming.cashflow.repaymentPlans) {
    const original = previous.cashflow?.repaymentPlans.find(
      ({ id, version }) => id === plan.id && version === plan.version,
    );
    if (!original) projectRepayment(plan);
    else if (JSON.stringify(original) !== JSON.stringify(plan)) return false;
  }
  for (const schedule of incoming.cashflow.schedules ?? []) {
    const original = previous.cashflow?.schedules?.find(
      ({ id, version }) => id === schedule.id && version === schedule.version,
    );
    if (!original) verifySourceBasis(incoming, schedule);
    else if (JSON.stringify(original) !== JSON.stringify(schedule))
      return false;
  }
  for (const plan of incoming.cashflow.nisaPlans ?? []) {
    const original = previous.cashflow?.nisaPlans?.find(
      ({ id, version }) => id === plan.id && version === plan.version,
    );
    if (original) {
      if (JSON.stringify(original) !== JSON.stringify(plan)) return false;
    } else {
      verifyNisaMember(incoming, plan);
      projectNisaCash(plan);
    }
  }
  const scenario = incoming.savingsScenarios?.[0];
  const nisaLink = incoming.cashflow.nisaLink;
  if (scenario && nisaLink) {
    const previousLink = previous.cashflow?.nisaLink;
    const changed = JSON.stringify(previousLink) !== JSON.stringify(nisaLink);
    const sameSource =
      previousLink?.planId === nisaLink.planId &&
      previousLink.version === nisaLink.version;
    if (previousLink && previousLink.opening.date !== nisaLink.opening.date)
      return false;
    const scenarioChanged =
      JSON.stringify(previous.savingsScenarios?.[0]) !==
      JSON.stringify(scenario);
    const repaymentChanged =
      JSON.stringify(previous.cashflow?.link) !==
      JSON.stringify(incoming.cashflow.link);
    if (changed || scenarioChanged || repaymentChanged) {
      const opening = resolveStart(incoming, scenario);
      if (opening.mode !== "manual") return false;
      validateNisaLink(
        incoming,
        scenario,
        opening,
        incoming.cashflow,
        !sameSource,
      );
    }
  }
  const link = incoming.cashflow.link;
  const changedLink =
    JSON.stringify(previous.cashflow?.link) !== JSON.stringify(link);
  if (changedLink)
    validateSourceSwitch(
      incoming,
      previous.cashflow,
      incoming.cashflow,
      jstDate(new Date().toISOString()),
    );
  if (scenario && link) {
    const opening = resolveStart(incoming, scenario);
    const before = previous.savingsScenarios?.[0];
    if (changedLink) {
      const next = linkedPlan(incoming.cashflow);
      if (opening.mode !== "manual") return false;
      if (next) {
        if (
          !latestRepaymentPlans(incoming.cashflow, link.memberId).includes(next)
        )
          return false;
        if (previous.cashflow)
          assertRepaymentBridge(
            before ?? scenario,
            previous.cashflow,
            opening,
            next,
          );
      }
      validateCurrentSchedules(
        incoming,
        incoming.cashflow,
        link,
        previous.cashflow?.link,
      );
      validateSavingsLinkChange(
        undefined,
        scenario,
        incoming.cashflow,
        opening,
      );
    } else if (JSON.stringify(before) !== JSON.stringify(scenario)) {
      const basis =
        JSON.stringify(before?.opening) === JSON.stringify(scenario.opening)
          ? link.opening
          : opening.mode === "manual"
            ? opening
            : null;
      if (!basis) return false;
      validateSavingsLinkChange(before, scenario, incoming.cashflow, basis);
    }
  }
  return true;
}

async function api(request: Request, env: Env, path: string) {
  const db = env.DB;
  // The capability shares the existing atomic operation stamp and CAS.
  // Only constant SQL fragments are used. Neither client input nor payload
  // can supply a server stamp.
  const extended = request.headers.get("X-Pfp-Contract") === "2";
  const writeTime = extended ? now + "||'|contract2'" : now;
  if (request.method === "GET" && path === "/api/state") {
    const canonical = await readCanonicalState(db);
    if (!canonical) return reply(200);
    // The optional stamp shares the revision's atomic write. Strip it from
    // the public timestamp and keep the business payload byte for byte.
    return reply(200, {
      ...(canonical.extended ? { contractVersion: 2 } : {}),
      revision: canonical.revision,
      payload: canonical.payload,
      savedAt: canonical.savedAt,
      history: canonical.history,
      ...(canonical.stampedOpId
        ? {
            operation: {
              id: canonical.stampedOpId,
              revision: canonical.revision,
            },
          }
        : {}),
    });
  }
  if (request.method === "GET" && path === "/api/diff-state") {
    const canonical = await readCanonicalState(db);
    if (!canonical) return reply(200);
    const currentAppState = businessState(canonical.payload);
    return reply(200, {
      ...(canonical.extended ? { contractVersion: 2 } : {}),
      revision: canonical.revision,
      state: appStateToLocalFirstDocument(currentAppState),
      tombstones: canonical.tombstones,
      updatedAt: canonical.savedAt,
      ...(canonical.stampedOpId
        ? {
            operation: {
              id: canonical.stampedOpId,
              revision: canonical.revision,
            },
          }
        : {}),
    });
  }
  if (request.method === "GET" && path.startsWith("/api/ops/")) {
    const opId = path.slice("/api/ops/".length);
    if (!validOperationId(opId))
      return reply(400, { error: "Invalid operationId" });
    const opRow = await db
      .prepare(
        "SELECT operationId, revision FROM local_first_ops WHERE operationId=?",
      )
      .bind(opId)
      .first<{ operationId: string; revision: number }>();
    if (opRow) {
      return reply(200, {
        found: true,
        operationId: opRow.operationId,
        newRevision: opRow.revision,
      });
    }
    // Fallback check against the atomic stamp on canonical app_state.savedAt
    // (protects against a crash between state update and ops table insert).
    const stateRow = await db
      .prepare("SELECT revision, savedAt FROM app_state WHERE id=1")
      .first<{ revision: number; savedAt: string }>();
    if (stateRow) {
      const stampedOpId = stateRow.savedAt.split("|").at(-1);
      if (stampedOpId === opId) {
        return reply(200, {
          found: true,
          operationId: opId,
          newRevision: stateRow.revision,
        });
      }
    }
    return reply(200, { found: false, operationId: opId });
  }
  if (request.method === "POST" && path === "/api/diff") {
    if (
      request.headers.get("Origin") !== env.ORIGIN ||
      request.headers.get("Content-Type") !== "application/json"
    )
      return reply(403);
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).length > DIFF_PAYLOAD_LIMIT)
      return reply(413, { error: "Payload too large" });
    const parsed = parseAndValidateDiffRequest(
      rawBody,
      request.headers.get("If-Match"),
    );
    if (!parsed.ok)
      return reply(parsed.error.status, {
        error: parsed.error.error,
        // A refusal names its operation, so that the client can tell it from
        // the same status of anything in between.
        ...(parsed.operationId ? { operationId: parsed.operationId } : {}),
      });
    const { operationId, baseRevision, diffs } = parsed.data;

    // 1. Idempotent replay check.
    const existingOp = await db
      .prepare(
        "SELECT operationId, revision FROM local_first_ops WHERE operationId=?",
      )
      .bind(operationId)
      .first<{ operationId: string; revision: number }>();
    if (existingOp) {
      return reply(200, {
        applied: true,
        idempotent: true,
        operationId,
        newRevision: existingOp.revision,
      });
    }

    // 2. Read canonical app_state & tombstones.
    const canonical = await readCanonicalState(db);
    if (canonical && canonical.stampedOpId === operationId) {
      return reply(200, {
        applied: true,
        idempotent: true,
        operationId,
        newRevision: canonical.revision,
      });
    }

    if (!canonical) {
      return reply(409, {
        serverRevision: 0,
        serverState: null,
        tombstones: [],
      });
    }

    const currentAppState = businessState(canonical.payload);
    if (canonical.extended && !extended)
      return reply(409, { error: "contract upgrade required", operationId });
    if (canonical.revision !== baseRevision) {
      return reply(409, {
        serverRevision: canonical.revision,
        serverState: appStateToLocalFirstDocument(currentAppState),
        tombstones: canonical.tombstones,
      });
    }

    // 3. Apply diffs onto canonical AppState enforcing tombstone persistence.
    const applied = applyDomainDiffsToAppState(
      currentAppState,
      diffs,
      canonical.tombstones,
    );
    if (!applied.ok) {
      return reply(applied.error.status, {
        error: applied.error.error,
        operationId,
      });
    }
    if (
      (!extended && usesExtendedRecords(applied.nextState)) ||
      !preservesArchive(currentAppState, applied.nextState)
    )
      return reply(409, { error: "record contract conflict", operationId });
    if (new TextEncoder().encode(applied.nextPayload).length > limit)
      return reply(413, { error: "Resulting document exceeds size limit" });

    try {
      const next = applied.nextState.savingsScenarios?.[0];
      const actual = applied.nextState.savingsActuals?.find(
        (row) => row.memberId === next?.memberId,
      );
      if (
        (next &&
          !preservesPlanHistory(
            currentAppState.savingsScenarios?.[0],
            next,
            actual,
          )) ||
        !validateStateTransition(currentAppState, applied.nextState)
      ) {
        return reply(422, {
          error: "Business transition validation failed",
          operationId,
        });
      }
    } catch {
      return reply(422, {
        error: "Business transition validation failed",
        operationId,
      });
    }

    // 4. Atomic transaction committing canonical app_state CAS, operationId,
    // and durable tombstones together via D1 batch.
    const nextRevision = baseRevision + 1;
    const statements: Statement[] = [
      db
        .prepare(
          `UPDATE app_state SET payload=?, revision=revision+1, savedAt=${writeTime}||'|'||? WHERE id=1 AND revision=? RETURNING revision`,
        )
        .bind(applied.nextPayload, operationId, baseRevision),
      db
        .prepare(
          `INSERT OR IGNORE INTO local_first_ops (operationId, revision, createdAt)
           SELECT ?, revision, ${now} FROM app_state WHERE id=1 AND revision=? AND savedAt LIKE '%|' || ?`,
        )
        .bind(operationId, nextRevision, operationId),
      ...applied.tombstonesToPersist.map((tomb) =>
        db
          .prepare(
            `INSERT INTO local_first_tombstones (collection, rowId, deletedAt)
             SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM app_state WHERE id=1 AND revision=? AND savedAt LIKE '%|' || ?)
             ON CONFLICT(collection, rowId) DO UPDATE SET
               deletedAt = CASE WHEN excluded.deletedAt > local_first_tombstones.deletedAt THEN excluded.deletedAt ELSE local_first_tombstones.deletedAt END`,
          )
          .bind(
            tomb.collection,
            tomb.rowId,
            tomb.deletedAt,
            nextRevision,
            operationId,
          ),
      ),
    ];

    const batchResults = await db.batch(statements);
    const written =
      (batchResults[0]?.results[0] as { revision: number } | undefined) ?? null;
    if (!written) {
      const latest = await readCanonicalState(db);
      return reply(409, {
        serverRevision: latest?.revision ?? 0,
        serverState: latest
          ? appStateToLocalFirstDocument(businessState(latest.payload))
          : null,
        tombstones: latest?.tombstones ?? [],
      });
    }

    return reply(200, {
      applied: true,
      idempotent: false,
      operationId,
      newRevision: written.revision,
      serverState: applied.nextDocument,
    });
  }
  if (
    request.method !== "POST" ||
    !["/api/import", "/api/save", "/api/restore"].includes(path)
  )
    return reply(404);
  if (
    request.headers.get("Origin") !== env.ORIGIN ||
    request.headers.get("Content-Type") !== "application/json"
  )
    return reply(403);
  const match = request.headers.get("If-Match");
  if (!match || !/^"(0|[1-9]\d*)"$/.test(match)) return reply(400);
  const version = Number(match.slice(1, -1));
  const operationId = request.headers.get("X-Pfp-Operation-Id");
  if (
    operationId !== null &&
    (path !== "/api/save" || !validOperationId(operationId))
  )
    return reply(400);
  if (
    !Number.isSafeInteger(version) ||
    (path === "/api/import") !== (version === 0)
  )
    return reply(400);
  if (Number(request.headers.get("Content-Length")) > limit) return reply(413);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > limit) return reply(413);
  let statement: Statement;
  try {
    const body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const head =
      version === 0
        ? null
        : await db
            .prepare("SELECT savedAt FROM app_state WHERE id=1 AND revision=?")
            .bind(version)
            .first<{ savedAt: string }>();
    const locked = head?.savedAt.split("|")[1] === "contract2";
    if (locked && !extended) return reply(409);
    if (path === "/api/restore") {
      const target = Number(body);
      if (
        !Number.isSafeInteger(target) ||
        target < 1 ||
        String(target) !== body
      )
        return reply(400);
      const old = await db
        .prepare(
          "SELECT payload,savedAt FROM app_state_history WHERE revision=?",
        )
        .bind(target)
        .first<{ payload: string; savedAt: string }>();
      if (!old || (locked && old.savedAt.split("|")[1] !== "contract2"))
        return reply(409);
      // The count refuses the restore when a database lacks the table that
      // keeps the processed months of members the version does not have.
      const current = await db
        .prepare(
          `SELECT payload, (SELECT COUNT(*) FROM savings_processed_months) AS processed
           FROM app_state WHERE id=1 AND revision=?`,
        )
        .bind(version)
        .first<{ payload: string }>();
      if (!current) return reply(409);
      const payload = withoutConfirmations(old.payload) ?? old.payload;
      const restored = JSON.parse(payload) as AppState;
      const merged = preserveCurrentMonths(
        restored,
        JSON.parse(current.payload) as AppState,
      );
      const next = merged === restored ? payload : JSON.stringify(merged);
      // Also when nothing was merged: a damaged version must not be confirmed.
      const checked = businessState(next);
      if (
        !preservesArchive(businessState(current.payload), checked) ||
        (!extended && usesExtendedRecords(checked))
      )
        return reply(409);
      statement = db
        .prepare(
          `UPDATE app_state SET payload=?1, revision=revision+1,savedAt=${writeTime} WHERE id=1 AND revision=?2 RETURNING revision`,
        )
        .bind(normalizeRatioPayload(next, checked), version);
    } else {
      const raw = JSON.parse(body) as { budget?: Record<string, unknown> };
      const rawSimpleEdited =
        raw.budget && Object.hasOwn(raw.budget, "simpleMonthlyExpenseEdited")
          ? raw.budget.simpleMonthlyExpenseEdited
          : undefined;
      const rejectRatio = () =>
        reply(422, { error: "invalid budget share", operationId });
      if (raw.budget) {
        try {
          readBurdenRatio(raw.budget);
        } catch {
          return rejectRatio();
        }
      }
      const incoming = businessState(body);
      const canonicalBody = normalizeRatioPayload(body, incoming);
      if (!extended && usesExtendedRecords(incoming)) return reply(409);
      if (operationId && incoming.cashflow) return reply(400);
      if (version !== 0) {
        if (
          incoming.cashflow &&
          incoming.cashflow.operation?.revision !== version + 1
        )
          return reply(400);
        const row = await db
          .prepare("SELECT payload FROM app_state WHERE id=1 AND revision=?")
          .bind(version)
          .first<{ payload: string }>();
        if (!row) return reply(409);
        const previous = businessState(row.payload);
        // Old clients can carry a ratio through a save, never change it implicitly.
        const intent =
          request.headers.get("X-Pfp-Burden-Ratio-Intent") ?? "unchanged";
        if (
          intent === "confirm"
            ? !incoming.budget.burdenRatioAdopted
            : intent !== "unchanged" ||
              !sameBurdenRatio(previous.budget, incoming.budget)
        )
          return rejectRatio();
        if (
          previous.budget.simpleMonthlyExpenseEdited &&
          rawSimpleEdited !== true
        )
          return reply(409);
        if (!preservesArchive(previous, incoming)) return reply(409);
        if (
          JSON.stringify(previous.savingsActuals) !==
          JSON.stringify(incoming.savingsActuals)
        )
          return reply(409);
        if (!validateStateTransition(previous, incoming)) return reply(400);
      } else if (incoming.cashflow?.nisaLink) {
        const scenario = incoming.savingsScenarios?.[0];
        if (!scenario) return reply(400);
        const opening = resolveStart(incoming, scenario);
        if (opening.mode !== "manual") return reply(400);
        validateNisaLink(incoming, scenario, opening, incoming.cashflow, false);
      }
      statement =
        version === 0
          ? db
              .prepare(
                `INSERT INTO app_state VALUES(1,1,10,?,${writeTime}) ON CONFLICT(id) DO NOTHING RETURNING revision`,
              )
              .bind(withoutConfirmations(canonicalBody) ?? canonicalBody)
          : db
              .prepare(
                `UPDATE app_state SET payload=?,revision=revision+1,savedAt=${writeTime}||? WHERE id=1 AND revision=? RETURNING revision`,
              )
              .bind(
                canonicalBody,
                operationId ? "|" + operationId : "",
                version,
              );
    }
  } catch {
    return reply(400);
  }
  const result = await statement.first<{ revision: number }>();
  return result ? reply(200, result) : reply(409);
}
export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (url.protocol !== "https:" || url.origin !== env.ORIGIN || url.search)
      return reply(403);
    try {
      if (!(await allowed(request, env))) return reply(403);
    } catch {
      return reply(403);
    }
    try {
      if (url.pathname.startsWith("/api/"))
        return await api(request, env, url.pathname);
      if (!["GET", "HEAD"].includes(request.method)) return reply(405);
      if (url.pathname === "/") url.pathname = "/index.html";
      const asset = await env.ASSETS.fetch(
        new Request(url, { method: request.method }),
      );
      const response = new Response(asset.body, asset);
      response.headers.set("Cache-Control", "private, no-store");
      response.headers.set(
        "Content-Security-Policy",
        "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      );
      response.headers.set("Referrer-Policy", "no-referrer");
      return response;
    } catch {
      return reply(503);
    }
  },
};
