import { monthEndDate } from "../../domain/month-end";
import {
  revise,
  ruleRevision,
  validateSavings,
  type Revision,
  type Rule,
  type SavingsCycle,
  type SavingsScenario,
  type Schedule,
} from "../../domain/savings";
import { shiftMonth } from "./savings-edit";

type Single = SavingsScenario["singles"][number];

export function planMonth(requested: string, anchor?: string) {
  monthEndDate(requested);
  return anchor && requested <= anchor ? shiftMonth(anchor, 1) : requested;
}

export function putSingle(
  scenario: SavingsScenario,
  entry: Single | null,
  previous?: Single,
  anchor?: string,
) {
  if (
    anchor &&
    [entry, previous].some((row) => row && row.date.slice(0, 7) <= anchor)
  )
    throw Error("実績月より後の月を選んでください。");
  if (entry && previous && JSON.stringify(entry) === JSON.stringify(previous))
    return scenario;
  const singles = scenario.singles.filter((row) => row.id !== previous?.id);
  if (entry) singles.push(entry);
  const next = { ...scenario, singles };
  validateSavings([next]);
  return next;
}

function putRevision(
  scenario: SavingsScenario,
  rule: Rule,
  revision: Revision,
  editing?: Revision,
) {
  if (editing && JSON.stringify(editing) === JSON.stringify(revision))
    return scenario;
  if (
    rule.revisions.some(
      (r) => r.effectiveFrom === revision.effectiveFrom && r !== editing,
    )
  )
    throw Error("同じ月に予約があります。その予定を開いて編集してください。");
  if (!scenario.rules.includes(rule)) {
    const next = {
      ...scenario,
      rules: [...scenario.rules, { ...rule, revisions: [revision] }],
    };
    validateSavings([next]);
    return next;
  }
  return revise(scenario, rule.id, revision).scenario;
}

function removeRevision(
  scenario: SavingsScenario,
  rule: Rule,
  revision: Revision,
) {
  const revisions = rule.revisions.filter((row) => row !== revision);
  const earliest = revisions.map((row) => row.effectiveFrom).sort()[0];
  if (
    scenario.overrides.some(
      (row) => row.ruleId === rule.id && (!earliest || row.month < earliest),
    )
  ) {
    return putRevision(
      scenario,
      rule,
      { effectiveFrom: revision.effectiveFrom, isActive: false },
      revision,
    );
  }
  const rules = revisions.length
    ? scenario.rules.map((row) => (row === rule ? { ...row, revisions } : row))
    : scenario.rules.filter((row) => row !== rule);
  const next = {
    ...scenario,
    rules,
  };
  validateSavings([next]);
  return next;
}

export type CycleRevision = Extract<Revision, { isActive: true }> & {
  cycle: SavingsCycle;
};

export function isCycle(
  revision: Revision | undefined,
): revision is CycleRevision {
  return !!(revision?.isActive && revision.cycle);
}

export function putCycle(
  scenario: SavingsScenario,
  id: string,
  value: Omit<CycleRevision, "effectiveFrom" | "isActive"> | null,
  editing?: Revision,
  anchor?: string,
) {
  const rule = scenario.rules.find((row) => row.id === id) ?? {
    id,
    revisions: [],
  };
  const recorded = !!(editing && anchor && editing.effectiveFrom <= anchor);
  if (!value) {
    if (!editing) throw Error("周期イベントを選んでください。");
    return recorded
      ? putRevision(scenario, rule, {
          effectiveFrom: planMonth(editing.effectiveFrom, anchor),
          isActive: false,
        })
      : removeRevision(scenario, rule, editing);
  }
  const start = value.cycle.start;
  if (
    anchor &&
    start <= anchor &&
    !(isCycle(editing) && editing.cycle.start === start)
  )
    throw Error("周期の起点は実績月より後の月を選んでください。");
  const effectiveFrom = recorded
    ? planMonth(editing.effectiveFrom, anchor)
    : isCycle(editing) && editing.cycle.start === start
      ? editing.effectiveFrom
      : start;
  // Moving an unrecorded first occurrence moves the existing revision.
  // Validate reservations before removing it, even if it is the only revision.
  if (editing && !recorded && effectiveFrom !== editing.effectiveFrom) {
    if (rule.revisions.some((row) => row.effectiveFrom === effectiveFrom))
      throw Error("同じ月に予約があります。その予定を開いて編集してください。");
    const next = {
      ...scenario,
      rules: scenario.rules.map((row) =>
        row === rule
          ? {
              ...row,
              revisions: row.revisions.map((rev) =>
                rev === editing
                  ? { ...value, effectiveFrom, isActive: true as const }
                  : rev,
              ),
            }
          : row,
      ),
    };
    validateSavings([next]);
    return next;
  }
  return putRevision(
    scenario,
    rule,
    { ...value, effectiveFrom, isActive: true },
    editing,
  );
}

export function putLivingChange(
  scenario: SavingsScenario,
  rule: Rule,
  requested: string,
  amount: number | null,
  editing?: Revision,
  anchor?: string,
) {
  const effectiveFrom = planMonth(requested, anchor);
  if (editing && (!editing.isActive || !editing.livingChange))
    throw Error("生活費の変更予定を選んでください。");
  if (editing && amount === null && (!anchor || editing.effectiveFrom > anchor))
    return removeRevision(scenario, rule, editing);
  const basis = editing ?? ruleRevision(rule, effectiveFrom);
  const earliest = rule.revisions.map((row) => row.effectiveFrom).sort()[0];
  if (!rule.householdLiving && (!earliest || effectiveFrom < earliest))
    throw Error("生活費を取り込んだ月以降を選んでください。");
  if (amount === null) {
    const original = ruleRevision(
      {
        ...rule,
        revisions: rule.revisions.filter(
          (row) => !row.isActive || !row.livingChange,
        ),
      },
      effectiveFrom,
    );
    return putRevision(
      scenario,
      rule,
      original?.isActive
        ? { effectiveFrom, isActive: true, schedule: original.schedule }
        : { effectiveFrom, isActive: false },
    );
  }
  const schedule: Schedule = {
    label: basis?.isActive ? basis.schedule.label : "生活費",
    day: basis?.isActive ? basis.schedule.day : 31,
    direction: "expense",
    amount: { mode: "direct", yen: amount },
  };
  return putRevision(
    scenario,
    rule,
    { effectiveFrom, isActive: true, schedule, livingChange: true },
    editing,
  );
}
