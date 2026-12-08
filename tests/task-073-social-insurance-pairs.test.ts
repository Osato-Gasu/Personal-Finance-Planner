import { describe, expect, it } from "vitest";
import { Store } from "../src/app/store";
import { fileStateKey } from "../src/data/file-storage";
import {
  oldBackup,
  prepareCutover,
  validateLedger,
} from "../src/data/portable-storage";
import {
  LEGACY_TAKE_HOME_REPAIR_REQUIRED,
  SCHEMA_VERSION_9_STORAGE_KEY,
  STORAGE_KEY,
  StorageRepository,
} from "../src/data/storage-repository";
import { resolveIncomeTarget } from "../src/domain/linked-value";
import {
  createInitialState,
  reduceState,
  type AppState,
} from "../src/domain/state";
import { calculateTakeHome } from "../src/domain/take-home-calculator";
import { resolveCurrentTakeHomeContext } from "../src/domain/take-home-current-context";
import {
  createCalculatedTakeHomePlan,
  needsSocialInsuranceRepair,
  parseTakeHomePlan,
  SOCIAL_INSURANCE_PAIR_ERROR,
  type CalculatedTakeHomePlan,
  type SocialInsuranceMode,
  type StandardRemunerationMode,
} from "../src/domain/take-home-plan";

const date = "2026-08-13";
const insuranceModes: SocialInsuranceMode[] = [
  "kyokai-auto",
  "manual",
  "unsupported-uncomputed",
];
const remunerationModes: StandardRemunerationMode[] = [
  "exact-standard-remuneration",
  "estimate-from-remuneration",
  "manual-total",
  "unsupported-uncomputed",
];
const allowed = new Set([
  "kyokai-auto/exact-standard-remuneration",
  "kyokai-auto/estimate-from-remuneration",
  "manual/manual-total",
  "unsupported-uncomputed/unsupported-uncomputed",
]);
const cases = insuranceModes.flatMap((mode) =>
  remunerationModes.map((standardRemunerationMode) => ({
    mode,
    standardRemunerationMode,
    valid: allowed.has([mode, standardRemunerationMode].join("/")),
  })),
);

function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined)
    throw new Error("synthetic fixture missing");
  return value;
}

function fixture() {
  const state = createInitialState();
  const member = required(state.members[0]);
  const target = required(state.incomeTargets[0]);
  const plan = createCalculatedTakeHomePlan({
    id: "synthetic-073",
    memberId: member.id,
    targetYear: 2026,
    birthDate: "1990-01-01",
    residencePrefecture: "JP-13",
  });
  plan.compensation.annualTaxableSalaryYen = 6_000_000;
  plan.employment.oneEmployerFullYearConfirmed = true;
  plan.employment.salaryIncomeOnlyConfirmed = true;
  Object.assign(plan.socialInsurance, {
    mode: "manual",
    standardRemunerationMode: "manual-total",
  });
  plan.socialInsurance.manual = {
    annualHealthInsuranceYen: 90_000,
    annualCareInsuranceYen: 0,
    annualAdditionalInsuranceYen: 0,
    annualPensionYen: 0,
    annualEmploymentInsuranceYen: 0,
    annualOtherStatutoryDeductionYen: 0,
  };
  plan.residentTax = {
    mode: "manual-annual",
    assessmentYear: 2026,
    annualResidentTaxYen: 100_000,
    zeroYenConfirmed: false,
    municipalityNote: "",
  };
  state.takeHomePlans = [plan];
  return { state, plan, member, target };
}

function memory(key?: string, raw?: string) {
  const values = new Map<string, string>();
  if (key && raw) values.set(key, raw);
  let writes = 0;
  const repository = new StorageRepository({
    getItem: (name) => values.get(name) ?? null,
    setItem: (name, data) => {
      writes += 1;
      values.set(name, data);
    },
    removeItem: (name) => {
      writes += 1;
      values.delete(name);
    },
  });
  return { repository, values, writes: () => writes };
}
function legacy(state: AppState) {
  return JSON.stringify({ ...state, schemaVersion: 9 });
}
const repair = (plan: CalculatedTakeHomePlan) => ({
  type: "repair-take-home-social-insurance" as const,
  repairs: [
    {
      planId: plan.id,
      mode: "manual" as const,
      standardRemunerationMode: "manual-total" as const,
    },
  ],
});

describe("TASK-073 social-insurance pair contract", () => {
  it.each(cases)(
    "$mode / $standardRemunerationMode valid=$valid",
    ({ mode, standardRemunerationMode, valid }) => {
      const { state, plan, member } = fixture();
      const candidate = structuredClone(plan);
      Object.assign(candidate.socialInsurance, {
        mode,
        standardRemunerationMode,
      });
      const direct = () => parseTakeHomePlan(candidate);
      const add = () =>
        reduceState(
          { ...state, takeHomePlans: [] },
          { type: "add-take-home-plan", plan: candidate },
        );
      const update = () =>
        reduceState(state, {
          type: "update-take-home-plan",
          planId: plan.id,
          plan: candidate,
        });
      const incoming = { ...state, takeHomePlans: [candidate] };
      const control = JSON.stringify(state);
      const { repository, values, writes } = memory(STORAGE_KEY, control);
      const external = [JSON.stringify(incoming), legacy(incoming)];
      for (const parse of [
        direct,
        add,
        update,
        ...external.map((raw) => () => repository.prepareImport(raw)),
      ]) {
        if (valid) expect(parse).not.toThrow();
        else expect(parse).toThrow(SOCIAL_INSURANCE_PAIR_ERROR);
      }
      if (!valid) {
        for (const raw of external)
          expect(() =>
            repository.commitImport({ preview: incoming, serialized: raw }),
          ).toThrow(SOCIAL_INSURANCE_PAIR_ERROR);
      }
      const calculation = calculateTakeHome(candidate, member);
      if (valid)
        expect(calculation.warnings).not.toContain(SOCIAL_INSURANCE_PAIR_ERROR);
      else
        expect(calculation).toMatchObject({
          status: "incomplete",
          warnings: [SOCIAL_INSURANCE_PAIR_ERROR],
          annualTakeHomeYen: null,
          averageMonthlyTakeHomeYen: null,
        });
      expect(writes()).toBe(0);
      expect(values.get(STORAGE_KEY)).toBe(control);
    },
  );

  it("recovers a saved mismatch only through an explicit valid pair and keeps other data", () => {
    const { state, plan, member, target } = fixture();
    const good = {
      ...structuredClone(plan),
      id: "other-year",
      targetYear: 2025,
      mode: "legacy-manual" as const,
      manualAverageMonthlyTakeHomeYen: 212_345,
    };
    state.takeHomePlans.push(good);
    state.budgetIncomePolicies = [
      { targetId: target.id, mode: "auto-take-home" },
    ];
    const goodResult = calculateTakeHome(plan, member);
    expect(goodResult.status).toBe("complete");
    plan.socialInsurance.standardRemunerationMode =
      "estimate-from-remuneration";
    const raw = JSON.stringify({
      ...state,
      takeHomePlans: [
        { ...plan, unknownSavedMarker: "preserve synthetic marker" },
        good,
      ],
    });
    const { repository, values, writes } = memory(STORAGE_KEY, raw);
    const saved = required(repository.load());
    const store = new Store(
      saved,
      repository,
      undefined,
      undefined,
      false,
      true,
    );
    expect(needsSocialInsuranceRepair(required(saved.takeHomePlans[0]))).toBe(
      true,
    );
    expect(resolveCurrentTakeHomeContext(saved, date)).toMatchObject({
      message: SOCIAL_INSURANCE_PAIR_ERROR,
      result: { annualTakeHomeYen: null },
    });
    expect(resolveIncomeTarget(saved, target.id, date).status).toBe(
      "broken-link",
    );
    expect(
      calculateTakeHome(required(saved.takeHomePlans[1]), member)
        .averageMonthlyTakeHomeYen,
    ).toBe(212_345);
    expect(() => repository.export(saved)).toThrow(SOCIAL_INSURANCE_PAIR_ERROR);
    expect(() =>
      store.dispatch({
        type: "set-take-home-plan-active",
        planId: plan.id,
        active: false,
      }),
    ).toThrow(SOCIAL_INSURANCE_PAIR_ERROR);
    expect(writes()).toBe(0);
    expect(values.get(STORAGE_KEY)).toBe(raw);
    store.dispatch({
      type: "rename-member",
      memberId: member.id,
      displayName: "合成の別名",
    });
    expect(writes()).toBe(1);
    expect(
      (JSON.parse(required(values.get(STORAGE_KEY))) as AppState)
        .takeHomePlans[0],
    ).toEqual((JSON.parse(raw) as AppState).takeHomePlans[0]);
    store.dispatch(repair(plan));
    const reloaded = required(repository.load());
    expect(reloaded.members[0]?.displayName).toBe("合成の別名");
    expect(reloaded.takeHomePlans[1]).toMatchObject({
      id: good.id,
      manualAverageMonthlyTakeHomeYen: 212_345,
    });
    expect(
      calculateTakeHome(required(reloaded.takeHomePlans[0]), member),
    ).toEqual(goodResult);
    expect(resolveIncomeTarget(reloaded, target.id, date).status).toBe(
      "selected",
    );
    expect(
      repository.prepareImport(repository.export(reloaded)).preview
        .takeHomePlans,
    ).toEqual(reloaded.takeHomePlans);
  });

  it("reads a legacy-key mismatch with zero automatic writes and preserves the old bytes on repair", () => {
    const { state, plan, member } = fixture();
    plan.socialInsurance.standardRemunerationMode =
      "exact-standard-remuneration";
    const second = {
      ...structuredClone(plan),
      id: "second-repair",
      active: false,
    };
    state.takeHomePlans.push(second);
    const bytes = legacy(state);
    const { repository, values, writes } = memory(
      SCHEMA_VERSION_9_STORAGE_KEY,
      bytes,
    );
    const loaded = repository.loadWithStatus();
    expect(loaded).toMatchObject({
      status: "migrated-unsaved",
      persisted: false,
    });
    const store = new Store(
      required(loaded.state),
      repository,
      undefined,
      undefined,
      false,
      true,
    );
    expect(() =>
      store.dispatch({
        type: "rename-member",
        memberId: member.id,
        displayName: "合成",
      }),
    ).toThrow(LEGACY_TAKE_HOME_REPAIR_REQUIRED);
    expect(() => store.dispatch(repair(plan))).toThrow(
      LEGACY_TAKE_HOME_REPAIR_REQUIRED,
    );
    expect(writes()).toBe(0);
    expect(values.has(STORAGE_KEY)).toBe(false);
    store.dispatch({
      ...repair(plan),
      repairs: [...repair(plan).repairs, ...repair(second).repairs],
    });
    expect(writes()).toBe(1);
    expect(values.get(SCHEMA_VERSION_9_STORAGE_KEY)).toBe(bytes);
    const repaired = required(repository.load());
    expect(repaired.takeHomePlans.some(needsSocialInsuranceRepair)).toBe(false);
    expect(
      repository.prepareImport(repository.export(repaired)).preview
        .takeHomePlans,
    ).toEqual(repaired.takeHomePlans);
  });

  it("retains the read baseline after a staged file save aborts", async () => {
    const { state, plan, member } = fixture();
    plan.socialInsurance.standardRemunerationMode =
      "exact-standard-remuneration";
    let durable = JSON.stringify(state);
    let staging: string | undefined;
    let fail = true;
    const repository = new StorageRepository({
      getItem: (key) => (key === STORAGE_KEY ? (staging ?? durable) : null),
      setItem: (_key, bytes) => {
        staging = bytes;
      },
      removeItem: () => {
        throw new Error("unexpected removal");
      },
    });
    const store = new Store(
      required(repository.load()),
      repository,
      undefined,
      async (run) => {
        try {
          const result = run();
          await Promise.resolve();
          if (fail) throw new Error("synthetic transaction abort");
          durable = required(staging);
          return result;
        } finally {
          staging = undefined;
        }
      },
      true,
      true,
    );
    await expect(store.dispatchFromUi(repair(plan))).rejects.toThrow(
      "synthetic transaction abort",
    );
    expect(durable).toBe(JSON.stringify(state));
    fail = false;
    await store.dispatchFromUi({
      type: "rename-member",
      memberId: member.id,
      displayName: "合成の再試行",
    });
    expect((JSON.parse(durable) as AppState).takeHomePlans).toEqual(
      state.takeHomePlans,
    );
    await store.dispatchFromUi(repair(plan));
    expect(
      required(repository.load()).takeHomePlans.some(
        needsSocialInsuranceRepair,
      ),
    ).toBe(false);
  });

  it("preserves the actual invalid plan token text in unrelated saves", () => {
    const { state, plan, member } = fixture();
    plan.socialInsurance.standardRemunerationMode =
      "estimate-from-remuneration";
    const rawPlan = JSON.stringify(
      {
        ...plan,
        unknown: {
          tokens: ["[{takeHomePlans}]", 'a quoted "value"', "lossless-number"],
        },
      },
      null,
      2,
    ).replace('"lossless-number"', "9007199254740993");
    const raw = JSON.stringify({ ...state, takeHomePlans: ["raw-plan"] })
      .replace('"raw-plan"', () => rawPlan)
      .replace('"takeHomePlans"', '"takeHomePl\\u0061ns"');
    const { repository, values, writes } = memory(STORAGE_KEY, raw);
    const store = new Store(
      required(repository.load()),
      repository,
      undefined,
      undefined,
      false,
      true,
    );
    for (const displayName of ["合成の改名1", "合成の改名2"]) {
      store.dispatch({
        type: "rename-member",
        memberId: member.id,
        displayName,
      });
      expect(required(values.get(STORAGE_KEY))).toContain(rawPlan);
      expect(store.getState().members[0]?.displayName).toBe(displayName);
    }
    expect(writes()).toBe(2);
  });

  it("keeps an existing version 10 file path exact during authorized cutover", async () => {
    const { state, plan } = fixture();
    plan.socialInsurance.standardRemunerationMode =
      "exact-standard-remuneration";
    const raw = JSON.stringify({
      ...state,
      takeHomePlans: [{ ...plan, futureField: "exact-token" }],
    }).replace('"exact-token"', "9007199254740993");
    const entry = fileStateKey("file:///C:/synthetic/task-073.html");
    const source = { [entry]: raw };
    const backup = await oldBackup(crypto, source, entry);
    expect(backup.state).toBe(raw);
    const ledger = await prepareCutover(
      crypto,
      {
        format: "personal-finance-planner:cutover-record:v1",
        mode: "migrate",
        region: "synthetic-task073",
        entry,
        issuedAt: "2026-12-06T01:00:00Z",
        sha256: backup.sha256,
        challenge: "synthetic-task073-cutover",
      },
      source,
    );
    expect(ledger.paths[entry]?.state).toBe(raw);
    expect(ledger.source[entry]).toBe(raw);
    expect(validateLedger(ledger).paths[entry]?.state).toBe(raw);

    // Older ledgers normalized the path on cutover, while retaining source.
    const previousCanonical = JSON.stringify(
      memory(STORAGE_KEY, raw).repository.load(),
    );
    const legacyLedger = {
      ...ledger,
      paths: {
        ...ledger.paths,
        [entry]: { generation: 1, state: previousCanonical },
      },
    };
    expect(validateLedger(legacyLedger).paths[entry]?.state).toBe(
      previousCanonical,
    );
  });

  it("does not let a profile edit change an unrepaired plan via reload-time fallback", () => {
    const { state, plan, member } = fixture();
    member.birthDate = "1990-01-01";
    member.residencePrefecture = "JP-13";
    plan.socialInsurance.standardRemunerationMode =
      "estimate-from-remuneration";
    const raw = JSON.stringify({
      ...state,
      takeHomePlans: [
        { ...plan, birthDate: undefined, residencePrefecture: undefined },
      ],
    });
    const { repository, values, writes } = memory(STORAGE_KEY, raw);
    const store = new Store(
      required(repository.load()),
      repository,
      undefined,
      undefined,
      false,
      true,
    );
    const editProfile = {
      type: "update-member-profile" as const,
      memberId: member.id,
      birthDate: "1960-01-01",
      residencePrefecture: "JP-27",
    };
    expect(() => store.dispatch(editProfile)).toThrow(
      SOCIAL_INSURANCE_PAIR_ERROR,
    );
    expect(writes()).toBe(0);
    expect(values.get(STORAGE_KEY)).toBe(raw);
    store.dispatch(repair(plan));
    store.dispatch(editProfile);
    const reloaded = required(repository.load());
    expect(reloaded.takeHomePlans[0]).toMatchObject({
      birthDate: "1990-01-01",
      residencePrefecture: "JP-13",
    });
    expect(reloaded.members[0]).toMatchObject({
      birthDate: "1960-01-01",
      residencePrefecture: "JP-27",
    });
  });

  it("never grants the compatibility exception to unknown enums, malformed fields, or unobserved data", () => {
    const { state, plan } = fixture();
    plan.socialInsurance.standardRemunerationMode =
      "exact-standard-remuneration";
    const blank = memory();
    expect(() => blank.repository.save(state)).toThrow(
      SOCIAL_INSURANCE_PAIR_ERROR,
    );
    expect(blank.writes()).toBe(0);
    const badEnum = JSON.stringify(state).replace(
      "exact-standard-remuneration",
      "synthetic-unknown",
    );
    const badShape = JSON.stringify(state).replace(
      '"annualHealthInsuranceYen":90000',
      '"annualHealthInsuranceYen":-1',
    );
    for (const raw of [badEnum, badShape]) {
      const source = memory(STORAGE_KEY, raw);
      expect(() => source.repository.load()).toThrow();
      expect(source.values.get(STORAGE_KEY)).toBe(raw);
      expect(source.writes()).toBe(0);
    }
  });
});
