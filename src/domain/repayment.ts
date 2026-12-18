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
  id?: string;
  draw?: { date: string; amount: number };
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
  extras: readonly {
    id?: string;
    date: string;
    amount: number;
    loan: number;
  }[];
}

export interface RepaymentEvent {
  id: string;
  loanId: string;
  date: string;
  kind: "draw" | "regular" | "extra";
  configured: bigint;
  paid: bigint;
  principal: bigint;
  interest: bigint;
  unused: bigint;
  balance: bigint;
  unpaidInterest: bigint;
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
  const loans = plan.loans.map((loan, index) => {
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
    const drawDay = loan.draw ? dayNumber(loan.draw.date) : null;
    const drawAmount = yenAmount(loan.draw?.amount ?? 0);
    if (
      drawDay !== null &&
      (drawDay <= cutoff ||
        drawDay > first ||
        drawAmount === 0n ||
        principal !== 0n ||
        interest !== 0n)
    ) {
      throw new Error("借入実行日・実行額・開始残高を確認してください。");
    }
    return {
      ...loan,
      id: loan.id ?? String(index),
      drawDay,
      drawAmount,
      first,
      principal,
      interest,
      last: cutoff,
      rate: yenAmount(loan.rateBasisPoints),
      payoff:
        drawDay === null && principal === 0n && interest === 0n
          ? plan.cutoff
          : (null as string | null),
      totals: blankTotals(),
    };
  });
  const months = [];
  const events: RepaymentEvent[] = [];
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
  const extras = plan.extras.map((event, index) => {
    const loan = loans[event.loan];
    if (!loan) throw new Error("追加返済の借入先を指定してください。");
    const day = eventDay(event.date);
    if (loan.drawDay !== null && day < loan.drawDay)
      throw new Error("借入実行より前に返済できません。");
    return {
      ...event,
      id: event.id ?? String(index).padStart(12, "0"),
      day,
      amount: yenAmount(event.amount),
    };
  });
  for (const loan of loans) if (loan.draw) eventDay(loan.draw.date);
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
      const scheduled: {
        id: string;
        day: number;
        kind: RepaymentEvent["kind"];
        amount: bigint;
      }[] = [];
      if (
        loan.drawDay !== null &&
        loan.drawDay >= start &&
        loan.drawDay <= end
      ) {
        scheduled.push({
          id: JSON.stringify([loan.id, "draw"]),
          day: loan.drawDay,
          kind: "draw",
          amount: loan.drawAmount,
        });
      }
      if (loan.payoff === null && loan.first <= end) {
        const day =
          loan.first >= start
            ? loan.first
            : Math.min(end, start + loan.day - 1);
        scheduled.push({
          id: JSON.stringify([loan.id, "regular", month]),
          day,
          kind: "regular",
          amount: yenAmount(loan.overrides[month] ?? loan.monthly),
        });
      }
      for (const event of extras) {
        if (event.loan === index && event.day >= start && event.day <= end)
          scheduled.push({
            ...event,
            id: JSON.stringify([loan.id, "extra", event.id]),
            kind: "extra",
          });
      }
      const order = { draw: 0, regular: 1, extra: 2 };
      scheduled.sort(
        (a, b) =>
          a.day - b.day ||
          order[a.kind] - order[b.kind] ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
      const result = blankTotals();
      for (const { id, day, kind, amount } of scheduled) {
        const date = labelOf(day);
        if (kind === "draw") {
          loan.principal = amount;
          loan.last = day;
          events.push({
            id,
            loanId: loan.id,
            date,
            kind,
            configured: amount,
            paid: 0n,
            principal: amount,
            interest: 0n,
            unused: 0n,
            balance: amount,
            unpaidInterest: 0n,
          });
          continue;
        }
        const dueOnDate = loan.payoff === null || loan.payoff === date;
        if (dueOnDate) {
          if (kind === "regular") regularPlanned += amount;
          else extraPlanned += amount;
        }
        if (loan.payoff === null) {
          loan.interest += loan.principal * loan.rate * BigInt(day - loan.last);
          loan.last = day;
        }
        const due = loan.interest / interestUnit;
        const interest = amount < due ? amount : due;
        const remainder = amount - interest;
        const principal =
          remainder < loan.principal ? remainder : loan.principal;
        const paid = interest + principal;
        const unused = amount - paid;
        result.paid += paid;
        result[kind === "regular" ? "regularPaid" : "extraPaid"] += paid;
        result.interest += interest;
        result.principal += principal;
        result.unused += unused;
        loan.interest -= interest * interestUnit;
        loan.principal -= principal;
        if (
          loan.payoff === null &&
          loan.principal === 0n &&
          loan.interest < interestUnit
        ) {
          loan.payoff = date;
          loan.interest = 0n;
        }
        if (dueOnDate)
          events.push({
            id,
            loanId: loan.id,
            date,
            kind,
            configured: amount,
            paid,
            principal,
            interest,
            unused,
            balance: loan.principal,
            unpaidInterest: loan.interest / interestUnit,
          });
      }
      loan.totals = totals([loan.totals, result]);
      const accrued =
        loan.interest +
        loan.principal * loan.rate * BigInt(Math.max(0, end - loan.last));
      return {
        ...result,
        balance: loan.principal,
        unpaidInterest: accrued / interestUnit,
        unpaidInterestRemainder: accrued % interestUnit,
      };
    });
    const payment = totals(byLoan);
    const borrowed = loans.reduce(
      (sum, loan) =>
        loan.drawDay !== null && loan.drawDay >= start && loan.drawDay <= end
          ? sum + loan.drawAmount
          : sum,
      0n,
    );
    cash +=
      yenAmount(values.income) +
      bonus +
      borrowed -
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
    loanId: loan.id,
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
    events,
    byLoan,
    payoff,
    totalPaid: payoff === null ? null : sum.paid,
    totalInterest: payoff === null ? null : sum.interest,
  };
}
