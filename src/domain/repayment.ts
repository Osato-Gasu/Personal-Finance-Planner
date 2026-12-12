// All dates are JST calendar labels. UTC is only used to count calendar days.
const dayMs = 86_400_000;
const interestUnit = 365n * 10_000n;
const horizon = 360;

export interface MonthlyCash {
  income: number;
  living: number;
  nisa: number;
  ideco: number;
  regularBudget: number;
  extraBudget: number;
}

export interface RepaymentLoan {
  name: string;
  principal: number;
  rateBasisPoints: number;
  confirmedInterest: number;
  accruedInterest: number;
  monthly: number;
  firstDate: string;
  day: number;
  overrides: Readonly<Record<string, number>>;
}

export interface RepaymentPlan {
  cutoff: string;
  cash: number;
  defaults: MonthlyCash;
  overrides: Readonly<Record<string, Partial<MonthlyCash>>>;
  loans: readonly RepaymentLoan[];
  bonuses: readonly { date: string; amount: number }[];
  extras: readonly { date: string; amount: number; loan: number }[];
}

export function yenAmount(value: number): bigint {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Error("金額は0以上の整数円で入力してください。");
  return BigInt(value);
}

export function normalizeLiving(
  living: number,
  includedRepayment: number,
  includedNisa: number,
  includedIdeco: number,
): number {
  const result =
    yenAmount(living) -
    yenAmount(includedRepayment) -
    yenAmount(includedNisa) -
    yenAmount(includedIdeco);
  if (result < 0n) throw new Error("生活費に含む内訳が生活費を超えています。");
  return Number(result);
}

function dayNumber(label: string): number {
  const timestamp = Date.parse(label + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(label) ||
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString().slice(0, 10) !== label
  )
    throw new Error("有効な日付を入力してください。");
  return timestamp / dayMs;
}

function labelOf(day: number): string {
  const label = new Date(day * dayMs).toISOString().slice(0, 10);
  if (label.length !== 10 || label.startsWith("+"))
    throw new Error("試算期間が日付の範囲外です。");
  return label;
}

function monthEnd(month: string): number {
  const date = new Date(dayNumber(month + "-01") * dayMs);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.getTime() / dayMs - 1;
}

function blankTotals() {
  return {
    paid: 0n,
    principal: 0n,
    interest: 0n,
    unused: 0n,
    regularPaid: 0n,
    extraPaid: 0n,
  };
}

function totals(items: readonly ReturnType<typeof blankTotals>[]) {
  const result = blankTotals();
  for (const item of items)
    for (const key of [
      "paid",
      "principal",
      "interest",
      "unused",
      "regularPaid",
      "extraPaid",
    ] as const)
      result[key] += item[key];
  return result;
}

export function simulateRepayment(plan: RepaymentPlan) {
  const cutoff = dayNumber(plan.cutoff);
  if (monthEnd(plan.cutoff.slice(0, 7)) !== cutoff)
    throw new Error("基準日は前月末を指定してください。");
  let cash = yenAmount(plan.cash);
  const loans = plan.loans.map((loan) => {
    const first = dayNumber(loan.firstDate);
    if (
      first <= cutoff ||
      !Number.isInteger(loan.day) ||
      loan.day < 1 ||
      loan.day > 31
    )
      throw new Error("初回返済日と毎月の返済日を確認してください。");
    const principal = yenAmount(loan.principal);
    const interest =
      (yenAmount(loan.confirmedInterest) + yenAmount(loan.accruedInterest)) *
      interestUnit;
    return {
      ...loan,
      first,
      principal,
      interest,
      last: cutoff,
      rate: yenAmount(loan.rateBasisPoints),
      payoff:
        principal === 0n && interest === 0n
          ? plan.cutoff
          : (null as string | null),
      totals: blankTotals(),
    };
  });
  const months = [];
  const monthDates: { month: string; start: number; end: number }[] = [];
  let start = cutoff + 1;
  for (let i = 0; i < horizon; i++) {
    const month = labelOf(start).slice(0, 7);
    const end = monthEnd(month);
    monthDates.push({ month, start, end });
    start = end + 1;
  }
  const limit = start - 1;
  const eventDay = (date: string) => {
    const day = dayNumber(date);
    if (day <= cutoff || day > limit)
      throw new Error("入金・追加返済日は試算期間内を指定してください。");
    return day;
  };
  const bonuses = plan.bonuses.map((event) => ({
    day: eventDay(event.date),
    amount: yenAmount(event.amount),
  }));
  const extras = plan.extras.map((event) => {
    if (!loans[event.loan])
      throw new Error("追加返済の借入先を指定してください。");
    return {
      ...event,
      day: eventDay(event.date),
      amount: yenAmount(event.amount),
    };
  });
  for (const key of Object.keys(plan.defaults) as (keyof MonthlyCash)[])
    yenAmount(plan.defaults[key]);
  const validateMonth = (month: string) => {
    if (!monthDates.some((row) => row.month === month))
      throw new Error("上書き年月は試算期間内を指定してください。");
  };
  for (const month of Object.keys(plan.overrides)) validateMonth(month);
  for (const loan of loans) {
    yenAmount(loan.monthly);
    for (const [month, value] of Object.entries(loan.overrides)) {
      validateMonth(month);
      yenAmount(value);
    }
  }
  for (const { month, start, end } of monthDates) {
    const values = { ...plan.defaults, ...plan.overrides[month] };
    const bonus = bonuses.reduce(
      (n, event) =>
        event.day >= start && event.day <= end ? n + event.amount : n,
      0n,
    );
    let regularPlanned = 0n;
    let extraPlanned = 0n;
    const byLoan = loans.map((loan, index) => {
      const payments = new Map<number, { regular: bigint; extra: bigint }>();
      const on = (day: number) => {
        let event = payments.get(day);
        if (!event) {
          event = { regular: 0n, extra: 0n };
          payments.set(day, event);
        }
        return event;
      };
      if (loan.payoff === null && loan.first <= end) {
        const date =
          loan.first >= start
            ? loan.first
            : Math.min(end, start + loan.day - 1);
        on(date).regular = yenAmount(loan.overrides[month] ?? loan.monthly);
      }
      for (const event of extras)
        if (event.loan === index && event.day >= start && event.day <= end)
          on(event.day).extra += event.amount;
      const result = blankTotals();
      for (const [day, { regular, extra }] of [...payments].sort(
        ([a], [b]) => a - b,
      )) {
        // Keep payments on the payoff day, but exclude later scheduled amounts.
        if (loan.payoff === null || loan.payoff === labelOf(day)) {
          regularPlanned += regular;
          extraPlanned += extra;
        }
        if (loan.payoff === null) {
          loan.interest += loan.principal * loan.rate * BigInt(day - loan.last);
          loan.last = day;
        }
        for (const [kind, amount] of [
          ["regularPaid", regular],
          ["extraPaid", extra],
        ] as const) {
          const due = loan.interest / interestUnit;
          const interest = amount < due ? amount : due;
          const remainder = amount - interest;
          const principal =
            remainder < loan.principal ? remainder : loan.principal;
          const paid = interest + principal;
          result.paid += paid;
          result[kind] += paid;
          result.interest += interest;
          result.principal += principal;
          result.unused += amount - paid;
          loan.interest -= interest * interestUnit;
          loan.principal -= principal;
          if (
            loan.payoff === null &&
            loan.principal === 0n &&
            loan.interest < interestUnit
          ) {
            loan.payoff = labelOf(day);
            loan.interest = 0n;
          }
        }
      }
      loan.totals = totals([loan.totals, result]);
      const accrued =
        loan.interest +
        loan.principal * loan.rate * BigInt(Math.max(0, end - loan.last));
      return {
        ...result,
        balance: loan.principal,
        unpaidInterest: accrued / interestUnit,
      };
    });
    const payment = totals(byLoan);
    cash +=
      yenAmount(values.income) +
      bonus -
      yenAmount(values.living) -
      yenAmount(values.nisa) -
      yenAmount(values.ideco) -
      payment.paid;
    const shortfall = (planned: bigint, budget: number) => {
      const difference = planned - yenAmount(budget);
      return difference > 0n ? difference : 0n;
    };
    months.push({
      month,
      cash,
      bonus,
      nisa: values.nisa,
      byLoan,
      ...payment,
      balance: byLoan.reduce((n, row) => n + row.balance, 0n),
      unpaidInterest: byLoan.reduce((n, row) => n + row.unpaidInterest, 0n),
      regularShortfall: shortfall(regularPlanned, values.regularBudget),
      extraShortfall: shortfall(extraPlanned, values.extraBudget),
    });
  }
  const byLoan = loans.map((loan) => ({
    name: loan.name,
    payoff: loan.payoff,
    totalPaid: loan.payoff === null ? null : loan.totals.paid,
    totalInterest: loan.payoff === null ? null : loan.totals.interest,
  }));
  const payoff =
    loans.length > 0 && loans.every((loan) => loan.payoff !== null)
      ? (loans
          .map((loan) => loan.payoff ?? "")
          .sort()
          .at(-1) ?? null)
      : null;
  const sum = totals(loans.map((loan) => loan.totals));
  return {
    months,
    byLoan,
    payoff,
    totalPaid: payoff === null ? null : sum.paid,
    totalInterest: payoff === null ? null : sum.interest,
  };
}
