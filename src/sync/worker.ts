import { createRemoteJWKSet, jwtVerify } from "jose";
import { businessState, limit, validOperationId } from "./state";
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
  validateNisaLink,
  verifyNisaMember,
} from "../domain/cashflow-nisa-projection";

interface Statement {
  bind(...args: (string | number)[]): Statement;
  first<T>(): Promise<T | null>;
}
export interface Env {
  DB: { prepare(sql: string): Statement };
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
async function api(request: Request, env: Env, path: string) {
  const db = env.DB;
  if (request.method === "GET" && path === "/api/state") {
    const row = await db
      .prepare(
        "SELECT revision,payload,savedAt,(SELECT json_group_array(revision) FROM (SELECT revision FROM app_state_history ORDER BY revision DESC)) AS history FROM app_state WHERE id=1",
      )
      .first<{
        revision: number;
        payload: string;
        savedAt: string;
        history: string;
      }>();
    if (!row) return reply(200);
    // The optional stamp shares the revision's atomic write. Strip it from
    // the public timestamp and keep the business payload byte for byte.
    const [savedAt, id] = row.savedAt.split("|");
    return reply(200, {
      ...row,
      savedAt,
      history: JSON.parse(row.history) as number[],
      ...(validOperationId(id)
        ? { operation: { id, revision: row.revision } }
        : {}),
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
    if (path === "/api/restore") {
      const target = Number(body);
      if (
        !Number.isSafeInteger(target) ||
        target < 1 ||
        String(target) !== body
      )
        return reply(400);
      statement = db
        .prepare(
          `UPDATE app_state SET payload=(SELECT payload FROM app_state_history WHERE revision=?1), revision=revision+1,savedAt=${now} WHERE id=1 AND revision=?2 AND EXISTS(SELECT 1 FROM app_state_history WHERE revision=?1) RETURNING revision`,
        )
        .bind(target, version);
    } else {
      const incoming = businessState(body);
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
        if (previous.cashflow && !incoming.cashflow) return reply(400);
        if (
          previous.cashflow?.nisaPlans !== undefined &&
          incoming.cashflow?.nisaPlans === undefined
        )
          return reply(400);
        if (
          previous.cashflow?.nisaLink &&
          incoming.cashflow?.nisaLink === undefined
        )
          return reply(400);
        if (incoming.cashflow) {
          if (
            previous.cashflow?.nisaPlans?.some(
              (old) =>
                !incoming.cashflow?.nisaPlans?.some(
                  (plan) => plan.id === old.id,
                ),
            )
          )
            return reply(400);
          for (const plan of incoming.cashflow.repaymentPlans) {
            const original = previous.cashflow?.repaymentPlans.find(
              ({ id, version }) => id === plan.id && version === plan.version,
            );
            if (!original) projectRepayment(plan);
            else if (JSON.stringify(original) !== JSON.stringify(plan))
              return reply(400);
          }
          for (const schedule of incoming.cashflow.schedules ?? []) {
            const original = previous.cashflow?.schedules?.find(
              ({ id, version }) =>
                id === schedule.id && version === schedule.version,
            );
            if (!original) verifySourceBasis(incoming, schedule);
            else if (JSON.stringify(original) !== JSON.stringify(schedule))
              return reply(400);
          }
          for (const plan of incoming.cashflow.nisaPlans ?? []) {
            const original = previous.cashflow?.nisaPlans?.find(
              ({ id, version }) => id === plan.id && version === plan.version,
            );
            if (original) {
              if (JSON.stringify(original) !== JSON.stringify(plan))
                return reply(400);
            } else {
              verifyNisaMember(incoming, plan);
              projectNisaCash(plan);
            }
          }
          const scenario = incoming.savingsScenarios?.[0];
          const nisaLink = incoming.cashflow.nisaLink;
          if (scenario && nisaLink) {
            const previousLink = previous.cashflow?.nisaLink;
            const changed =
              JSON.stringify(previousLink) !== JSON.stringify(nisaLink);
            const sameSource =
              previousLink?.planId === nisaLink.planId &&
              previousLink.version === nisaLink.version;
            if (
              previousLink &&
              previousLink.opening.date !== nisaLink.opening.date
            )
              return reply(400);
            const scenarioChanged =
              JSON.stringify(previous.savingsScenarios?.[0]) !==
              JSON.stringify(scenario);
            const repaymentChanged =
              JSON.stringify(previous.cashflow?.link) !==
              JSON.stringify(incoming.cashflow.link);
            if (changed || scenarioChanged || repaymentChanged) {
              const opening = resolveStart(incoming, scenario);
              if (opening.mode !== "manual") return reply(400);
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
              if (opening.mode !== "manual") return reply(400);
              if (next) {
                if (
                  !latestRepaymentPlans(
                    incoming.cashflow,
                    link.memberId,
                  ).includes(next)
                )
                  return reply(400);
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
                JSON.stringify(before?.opening) ===
                JSON.stringify(scenario.opening)
                  ? link.opening
                  : opening.mode === "manual"
                    ? opening
                    : null;
              if (!basis) return reply(400);
              validateSavingsLinkChange(
                before,
                scenario,
                incoming.cashflow,
                basis,
              );
            }
          }
        }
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
                `INSERT INTO app_state VALUES(1,1,10,?,${now}) ON CONFLICT(id) DO NOTHING RETURNING revision`,
              )
              .bind(body)
          : db
              .prepare(
                `UPDATE app_state SET payload=?,revision=revision+1,savedAt=${now}||? WHERE id=1 AND revision=? RETURNING revision`,
              )
              .bind(body, operationId ? "|" + operationId : "", version);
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
