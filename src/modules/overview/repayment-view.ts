import {
  exactStorageInteger,
  numericField,
  type NumericKey,
} from "../../app/numeric-input";
import {
  normalizeLiving,
  simulateRepayment,
  type MonthlyCash,
  type RepaymentPlan,
} from "../../domain/repayment";
import {
  repaymentBudgetSource,
  repaymentNisaBalances,
} from "../../domain/repayment-context";
import type { AppState } from "../../domain/state";

const cashFields = [
  ["income", "税引後収入"],
  ["living", "返済・積立を除いた生活費"],
  ["nisa", "NISA積立"],
  ["ideco", "別払いiDeCo（控除済み・なしは0）"],
  ["regularBudget", "通常返済予算"],
  ["extraBudget", "追加返済予算"],
] as const;
const yen = (amount: bigint | number | null) =>
  amount === null ? "未計算" : amount.toLocaleString("ja-JP") + "円";

function assertSameStartingLoans(
  base: RepaymentPlan["loans"],
  comparison: RepaymentPlan["loans"],
) {
  if (base.length !== comparison.length)
    throw new Error("比較できません。両案で借入先の件数をそろえてください。");
  const fields = [
    ["name", "借入先名"],
    ["principal", "開始元本"],
    ["confirmedInterest", "確定未払利息"],
    ["accruedInterest", "経過利息"],
  ] as const;
  for (const [index, loan] of base.entries()) {
    const other = requireValue(comparison[index]);
    for (const [key, label] of fields)
      if (loan[key] !== other[key])
        throw new Error(
          `比較できません。借入先 ${String(index + 1)} の${label}を両案で同じにしてください。`,
        );
  }
}

function requireValue<T>(value: T | null | undefined): T {
  if (value == null)
    throw new Error("試算の入力欄または表示項目が見つかりません。");
  return value;
}

export function renderRepaymentView(
  main: HTMLElement,
  state: Readonly<AppState>,
  back: () => void,
) {
  const doc = main.ownerDocument;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) => {
    const node = doc.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (text: string, run: () => void) => {
    const b = el("button", text);
    b.type = "button";
    b.addEventListener("click", run);
    return b;
  };
  const input = (
    parent: HTMLElement,
    key: string,
    label: string,
    type = "number",
    quantity?: {
      key: NumericKey;
      instance: string;
      step?: string;
      inherited?: boolean;
    },
  ) => {
    const wrapped = el("label", label);
    const field = el("input");
    field.type = type;
    field.name = key;
    if (type === "number") {
      field.min = "0";
      field.step = quantity?.step ?? "1";
    }
    if (quantity)
      parent.append(
        numericField(
          {
            document: doc,
            input: field,
            label,
            ...quantity,
            onLocalStep: () => invalidate(),
          },
          wrapped,
        ),
      );
    else {
      wrapped.append(field);
      parent.append(wrapped);
    }
    return field;
  };
  const select = (parent: HTMLElement, label: string) => {
    const wrapper = el("label", label);
    const control = el("select");
    wrapper.append(control);
    parent.append(wrapper);
    return control;
  };
  function option(control: HTMLSelectElement, value: string, label: string) {
    const item = el("option", label);
    item.value = value;
    control.append(item);
  }
  const field = (root: HTMLElement, key: string) =>
    requireValue(root.querySelector<HTMLInputElement>(`input[name="${key}"]`));
  function amount(
    root: HTMLElement,
    key: string,
    optional = false,
  ): number | undefined {
    const f = field(root, key);
    if (optional && f.value === "" && f.validity.valid) return undefined;
    const parsed = exactStorageInteger(f.value, 1);
    if (!f.validity.valid || parsed === null)
      throw new Error(
        `${f.labels?.[0]?.textContent ?? key}を入力してください（なしは0）。`,
      );
    return parsed;
  }
  const required = (root: HTMLElement, key: string) =>
    amount(root, key) as number;
  const value = (root: HTMLElement, key: string) => field(root, key).value;
  const section = el("section");
  section.className = "repayment-view";
  const heading = el("h3", "月別の積立・返済シミュレーション");
  heading.tabIndex = -1;
  section.append(
    heading,
    button("総合サマリーへ戻る", back),
    el(
      "p",
      "試算専用です。画面を離れると未保存の入力は消えます。月末の見通しであり、日次の資金可否は保証しません。",
    ),
  );
  const common = el("fieldset");
  common.append(el("legend", "両案の開始条件"));
  common.append(
    el(
      "p",
      "比較する場合は、両案で借入先の順番・名前、開始元本、開始時の利息をそろえてください。",
    ),
  );
  const person = select(common, "対象人物");
  option(person, "", "家計・NISAを参照しない");
  for (const member of state.members.filter((item) => item.active))
    option(person, member.id, member.displayName);
  input(common, "cutoff", "前月末基準日（JST）", "date");
  input(common, "cash", "前月末の現預金", "number", {
    key: "repayment-cash",
    instance: "common",
  });
  section.append(common);

  const editors = el("div");
  section.append(editors);
  const error = el("p");
  error.setAttribute("role", "status");
  const output = el("div");
  const invalidate = () => {
    output.replaceChildren();
    error.textContent = "";
  };
  section.addEventListener("input", (event) => {
    if (event.target instanceof HTMLInputElement || event.target === person)
      invalidate();
  });

  function rows(
    parent: HTMLElement,
    label: string,
    specs: readonly (readonly [string, string, string?, string?])[],
    identity: string,
    kind: "loan" | "override" | "regular" | "bonus" | "extra",
    canRemove: () => boolean = () => true,
  ) {
    const group = el("fieldset");
    group.append(el("legend", label));
    const items: HTMLElement[] = [];
    let nextRow = 0;
    const add = (initial?: HTMLElement) => {
      const row = el("fieldset");
      items.push(row);
      const legend = el("legend", String(items.length));
      row.append(legend);
      const instance = JSON.stringify([identity, kind, nextRow++]);
      for (const [key, title, type, step] of specs) {
        const numericKey =
          (type && type !== "number") || key === "loan"
            ? undefined
            : ((key === "amount"
                ? `repayment-${kind}-amount`
                : `repayment-${key}`) as NumericKey);
        const f = input(
          row,
          key,
          title,
          type,
          numericKey
            ? { key: numericKey, instance, ...(step ? { step } : {}) }
            : undefined,
        );
        if (initial) f.value = value(initial, key);
      }
      row.append(
        button("末尾の行を削除", () => {
          if (items.at(-1) !== row) return;
          if (!canRemove()) {
            error.textContent =
              "借入先を削除する前に、末尾の借入先を指定した返済配分・上書き行を削除してください。";
            return;
          }
          items.pop();
          row.remove();
          invalidate();
          items.at(-1)?.lastElementChild?.removeAttribute("disabled");
        }),
      );
      items.at(-2)?.lastElementChild?.setAttribute("disabled", "");
      group.insertBefore(row, addButton);
    };
    const addButton = button(label + "を追加", () => {
      add();
      invalidate();
    });
    group.append(addButton);
    parent.append(group);
    return { add, items };
  }

  function editor(title: string, copy?: ReturnType<typeof buildEditor>) {
    const e = buildEditor(title);
    if (copy) {
      for (const [key] of cashFields)
        field(e.defaults, key).value = value(copy.defaults, key);
      e.adoption.member = copy.adoption.member;
      e.groups.forEach((group, index) =>
        copy.groups[index]?.items.forEach((row) => group.add(row)),
      );
    }
    return e;
  }
  function buildEditor(title: string) {
    const panel = el("details");
    panel.open = title === "基準案";
    panel.append(el("summary", title + "の入力"));
    const defaults = el("fieldset");
    defaults.append(el("legend", "通常月の既定値（円、なしは0）"));
    for (const [key, label] of cashFields)
      input(defaults, key, label, "number", {
        key: `repayment-${key}`,
        instance: JSON.stringify([title, "defaults"]),
      });
    const source = el("details");
    source.append(el("summary", "確定した家計の月を通常月に採用"));
    input(source, "month", "確認した家計の年月", "month");
    input(source, "repayment", "生活費に含む対象返済（なしは0）", "number", {
      key: "repayment-source-repayment",
      instance: title,
    });
    input(source, "nisa", "生活費に含む対象NISA（なしは0）", "number", {
      key: "repayment-source-nisa",
      instance: title,
    });
    input(source, "ideco", "生活費に含む対象iDeCo（なしは0）", "number", {
      key: "repayment-source-ideco",
      instance: title,
    });
    const confirmed = input(
      source,
      "confirmed",
      "この人物・年月の収入と生活費を本人が確認済み",
      "checkbox",
    );
    const sourceStatus = el(
      "p",
      "未採用。参照できない場合は既定値を手入力してください。",
    );
    sourceStatus.setAttribute("role", "status");
    const clearConfirmation = () => {
      confirmed.checked = false;
      sourceStatus.textContent = "未採用、または入力済みのコピーのままです。";
    };
    const adoption = { member: "" };
    person.addEventListener("change", () => {
      clearConfirmation();
      if (adoption.member && adoption.member !== person.value) {
        field(defaults, "income").value = "";
        field(defaults, "living").value = "";
        adoption.member = "";
        sourceStatus.textContent =
          "対象人物が変わったため、取り込んだ収入・生活費を消去しました。";
        invalidate();
      }
    });
    field(source, "month").addEventListener("input", clearConfirmation);
    source.append(
      button("家計から収入・生活費をコピー", () => {
        try {
          const month = value(source, "month");
          const data = repaymentBudgetSource(state, person.value, month);
          if (!data || !confirmed.checked)
            throw new Error(
              "家計を参照できないか本人確認がありません。手入力してください。",
            );
          const living = normalizeLiving(
            data.living,
            required(source, "repayment"),
            required(source, "nisa"),
            required(source, "ideco"),
          );
          field(defaults, "income").value = String(data.income);
          field(defaults, "living").value = String(living);
          adoption.member = person.value;
          sourceStatus.textContent = `${month} を採用。税引後収入 ${yen(data.income)}、対象分を除いた生活費 ${yen(living)}。積立と別払いiDeCoは別に入力してください。`;
          invalidate();
        } catch (e) {
          sourceStatus.textContent = (e as Error).message;
        }
      }),
      sourceStatus,
    );
    panel.append(
      defaults,
      source,
      el(
        "p",
        "上書きは空欄なら既定値、0ならその月だけ0です。借入先番号は借入先見出しの番号です。予算不足は警告し、入力した配分を自動変更しません。",
      ),
    );
    const loans = rows(
      panel,
      "借入先",
      [
        ["name", "借入先名", "text"],
        ["principal", "前月末の元本"],
        ["rate", "固定年利（%）", "number", "0.01"],
        ["confirmed", "基準日までの確定未払利息（円、なしは0）"],
        ["accrued", "確定未払と重複しない経過利息（円、なしは0）"],
        ["monthly", "通常返済月額"],
        ["first", "初回返済日", "date"],
        ["day", "以降の毎月の返済日（1〜31）"],
      ],
      title,
      "loan",
      (): boolean =>
        ![...regular.items, ...extras.items].some(
          (row) => Number(value(row, "loan")) === loans.items.length,
        ),
    );
    const overrides = rows(
      panel,
      "月別の収支・予算上書き",
      [["month", "年月", "month"], ...cashFields],
      title,
      "override",
    );
    const regular = rows(
      panel,
      "通常返済の月額上書き",
      [
        ["month", "年月", "month"],
        ["loan", "借入先番号"],
        ["amount", "変更月額"],
      ],
      title,
      "regular",
    );
    const bonuses = rows(
      panel,
      "税引後賞与",
      [
        ["date", "入金日", "date"],
        ["amount", "入金額"],
      ],
      title,
      "bonus",
    );
    const extras = rows(
      panel,
      "追加返済配分",
      [
        ["date", "追加返済日", "date"],
        ["loan", "借入先番号"],
        ["amount", "配分額"],
      ],
      title,
      "extra",
    );
    editors.append(panel);
    return {
      panel,
      defaults,
      adoption,
      groups: [loans, overrides, regular, bonuses, extras] as const,
    };
  }

  const base = editor("基準案");
  base.groups[0].add();
  let comparison: ReturnType<typeof buildEditor> | undefined;
  const copy = button("基準案をコピーして比較案を作る", () => {
    comparison = editor("比較案", base);
    comparison.panel.open = true;
    copy.disabled = true;
    invalidate();
    comparison.panel.querySelector("summary")?.focus();
  });
  function read(e: ReturnType<typeof buildEditor>): RepaymentPlan {
    const defaults = Object.fromEntries(
      cashFields.map(([k]) => [k, required(e.defaults, k)]),
    ) as unknown as MonthlyCash;
    const [loans, overrides, regular, bonuses, extras] = e.groups;
    const changes: Record<string, Partial<MonthlyCash>> = {};
    for (const row of overrides.items) {
      const month = value(row, "month");
      if (month in changes)
        throw new Error("収支上書きの年月が重複しています。");
      changes[month] = {};
      for (const [key] of cashFields) {
        const n = amount(row, key, true);
        if (n !== undefined) changes[month][key] = n;
      }
    }
    const loanIndex = (row: HTMLElement) => {
      const index = required(row, "loan") - 1;
      if (!loans.items[index])
        throw new Error("入力済みの借入先番号を指定してください。");
      return index;
    };
    const allocations = loans.items.map((): Record<string, number> => ({}));
    for (const row of regular.items) {
      const month = value(row, "month");
      const target = requireValue(allocations[loanIndex(row)]);
      const n = amount(row, "amount", true);
      if (n === undefined) continue;
      if (month in target)
        throw new Error("同じ借入先・年月の上書きが重複しています。");
      target[month] = n;
    }
    return {
      cutoff: value(common, "cutoff"),
      cash: required(common, "cash"),
      defaults,
      overrides: changes,
      loans: loans.items.map((row, index) => {
        const rate = value(row, "rate");
        if (!/^\d+(?:\.\d{1,2})?$/.test(rate))
          throw new Error("年利を0以上、小数第2位までで入力してください。");
        const [integer, fraction = ""] = rate.split(".");
        return {
          name: value(row, "name").trim() || `借入先 ${String(index + 1)}`,
          principal: required(row, "principal"),
          rateBasisPoints:
            Number(integer) * 100 + Number(fraction.padEnd(2, "0")),
          confirmedInterest: required(row, "confirmed"),
          accruedInterest: required(row, "accrued"),
          monthly: required(row, "monthly"),
          firstDate: value(row, "first"),
          day: required(row, "day"),
          overrides: requireValue(allocations[index]),
        };
      }),
      bonuses: bonuses.items.map((row) => ({
        date: value(row, "date"),
        amount: required(row, "amount"),
      })),
      extras: extras.items.map((row) => ({
        date: value(row, "date"),
        amount: required(row, "amount"),
        loan: loanIndex(row),
      })),
    };
  }

  const run = button("月別に試算する", () => {
    invalidate();
    try {
      const baseInput = read(base);
      const comparisonInput = comparison ? read(comparison) : null;
      if (comparisonInput)
        assertSameStartingLoans(baseInput.loans, comparisonInput.loans);
      const baseline = simulateRepayment(baseInput);
      const plans = [baseline];
      if (comparisonInput) plans.push(simulateRepayment(comparisonInput));
      const balances = plans.map((plan) =>
        repaymentNisaBalances(state, person.value, plan.months),
      );
      const filters = el("div");
      const month = select(filters, "表示する年月");
      for (const row of baseline.months) option(month, row.month, row.month);
      const lender = select(filters, "表示する借入先");
      option(lender, "", "全体");
      for (const [i, loan] of baseline.byLoan.entries())
        option(lender, String(i), `${String(i + 1)}・${loan.name}`);
      const results = el("div");
      results.className = "repayment-results";
      results.setAttribute("aria-live", "polite");
      const show = () => {
        results.replaceChildren();
        for (const [index, plan] of plans.entries()) {
          const row = requireValue(plan.months[month.selectedIndex]);
          const loan =
            lender.value === "" ? null : plan.byLoan[Number(lender.value)];
          const totals =
            lender.value === "" ? row : row.byLoan[Number(lender.value)];
          const summary = lender.value === "" ? plan : loan;
          const article = el("article");
          article.append(el("h4", index === 0 ? "基準案" : "比較案"));
          if (loan) article.append(el("p", loan.name));
          const list = el("dl");
          const add = (label: string, value: string) => {
            const group = el("div");
            group.append(el("dt", label), el("dd", value));
            list.append(group);
          };
          add("月末現預金（全体）", yen(row.cash));
          add(
            "NISA月末残高の概算",
            yen(balances[index]?.get(row.month) ?? null),
          );
          add("賞与入金（全体）", yen(row.bonus));
          add("支払", yen(totals?.paid ?? null));
          add("通常返済の実充当", yen(totals?.regularPaid ?? null));
          add("追加返済の実充当", yen(totals?.extraPaid ?? null));
          add("支払元本", yen(totals?.principal ?? null));
          add("支払利息", yen(totals?.interest ?? null));
          add("月末元本残高", yen(totals?.balance ?? null));
          add(
            "月末未払利息（円単位表示）",
            yen(totals?.unpaidInterest ?? null),
          );
          add("未充当", yen(totals?.unused ?? null));
          add(
            "完済日",
            summary?.payoff ?? "未計算（対象なし、または360か月内に完済せず）",
          );
          add("完済までの返済総額", yen(summary?.totalPaid ?? null));
          add("完済までの総利息", yen(summary?.totalInterest ?? null));
          if (row.regularShortfall > 0n)
            add("通常返済の予算不足（全体）", yen(row.regularShortfall));
          if (row.extraShortfall > 0n)
            add("追加返済の予算不足（全体）", yen(row.extraShortfall));
          if (row.cash < 0n) add("月末現預金の赤字（全体）", yen(-row.cash));
          article.append(list);
          results.append(article);
        }
      };
      month.addEventListener("change", show);
      lender.addEventListener("change", show);
      const target = select(filters, "貯金表に出す案（全借入先）");
      option(target, "0", "基準案");
      if (comparisonInput) option(target, "1", "比較案");
      const send = button("貯金表へ出力", () => {
        const plan = plans[Number(target.value)];
        if (!plan) return;
        if (plan.months.some((m) => m.paid > BigInt(Number.MAX_SAFE_INTEGER))) {
          error.textContent = "月別支払額が出力範囲を超えています。";
          return;
        }
        const data = {
          memberId:
            person.value || state.members.find((m) => m.role === "self")?.id,
          plan: target.value === "0" ? "基準案" : "比較案",
          rows: plan.months.map((m) => ({
            month: m.month,
            yen: Number(m.paid),
          })),
        };
        const link = el("a");
        link.href = URL.createObjectURL(
          new Blob([JSON.stringify(data)], { type: "application/json" }),
        );
        link.download = "repayment.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      });
      filters.append(
        el(
          "p",
          "全期間・全借入先の月別支払額を端末に保存します。対象人物未選択時は本人用です。貯金表で比較用に読み込んでください。",
        ),
        send,
      );
      output.append(filters, results);
      show();
      month.focus();
    } catch (e) {
      error.textContent = `未計算：${(e as Error).message}`;
    }
  });
  section.append(copy, run, error, output);
  main.append(section);
  heading.focus();
}
