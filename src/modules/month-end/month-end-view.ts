import { numericField, type NumericKey } from "../../app/numeric-input";
import type { Store } from "../../app/store";
import {
  actualFields,
  debtFields,
  emptyActual,
  emptyMonthEnd,
  jstDate,
  monthEndDate,
  type ActualValue,
  type MonthEndRevision,
  type MonthEndValues,
} from "../../domain/month-end";

interface Options {
  document: Document;
  store: Store;
  createId: () => string;
  now: () => string;
  writable: boolean;
  initialMonth?: string | undefined;
}

export function createMonthEndRenderer({
  document,
  store,
  createId,
  now,
  writable,
  initialMonth,
}: Options) {
  let month = initialMonth ?? jstDate(now()).slice(0, 7);
  let selectedRevision: string | null = null;
  const pendingFinalizations = new Set<string>();
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text?: string,
  ) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const previousSaveStatus = make("div");
  previousSaveStatus.id = "month-end-previous-save-status";
  previousSaveStatus.setAttribute("role", "status");

  return (main: HTMLElement): void => {
    const section = make("section");
    section.className = "month-end-editor";
    main.append(previousSaveStatus, section);
    const selectMonth = (nextMonth: string): void => {
      if (nextMonth !== month) previousSaveStatus.textContent = "";
      month = nextMonth;
      selectedRevision = null;
      refresh();
    };
    const refresh = (): void => {
      section.replaceChildren();
      const state = store.getState();
      const editGeneration = store.getSaveGeneration();
      const editMonth = month;
      const owner = state.members.find((member) => member.role === "self");
      if (!owner) return;
      const entries = state.monthEnds ?? [];
      const entry = entries.find(
        (item) => item.memberId === owner.id && item.month === month,
      );
      section.append(
        make("p", `${owner.displayName} ／ JST締日 ${monthEndDate(month)}`),
      );
      const monthLabel = make("label", "対象年月");
      const inputMonth = make("input");
      inputMonth.type = "month";
      inputMonth.value = month;
      inputMonth.addEventListener("change", () => {
        try {
          monthEndDate(inputMonth.value);
        } catch {
          inputMonth.value = month;
          return;
        }
        selectMonth(inputMonth.value);
      });
      monthLabel.append(inputMonth);
      section.append(monthLabel);
      const savedMonths = make("select");
      savedMonths.setAttribute("aria-label", "保存済み対象年月");
      savedMonths.append(make("option", "保存済みの月を選択"));
      for (const date of entries
        .map((item) => item.month)
        .sort()
        .reverse()) {
        const option = make("option", date);
        option.value = date;
        savedMonths.append(option);
      }
      if (entry) savedMonths.value = month;
      savedMonths.addEventListener("change", () => {
        if (entries.some((item) => item.month === savedMonths.value)) {
          selectMonth(savedMonths.value);
        }
      });
      section.append(savedMonths);
      const active = entry?.revisions.at(-1);
      // A portable save publishes its new state only after the ledger commits.
      if (active && pendingFinalizations.has(active.id))
        selectedRevision = null;
      section.append(
        make("p", active ? `有効版 Rev${String(active.number)}` : "有効版なし"),
      );
      if (entry?.draft) section.append(make("p", "保存済み下書きあり"));

      const describe = (label: string, value: ActualValue): HTMLElement =>
        make(
          "li",
          `${label}：${value.yen === null ? "未入力" : `${value.yen.toLocaleString("ja-JP")} 円`}／${value.source || "出所なし"}／${value.confirmed ? "確認済み" : "未確認"}`,
        );
      if (entry && active) {
        const details = make("div");
        const showRevision = (revision: MonthEndRevision): void => {
          const values = make("ul");
          for (const [key, label] of actualFields)
            values.append(describe(label, revision.values[key]));
          for (const debt of revision.values.debts)
            for (const [key, label] of debtFields)
              values.append(
                describe(`${debt.name} [${debt.id}] ${label}`, debt[key]),
              );
          details.replaceChildren(
            make(
              "p",
              `Rev${String(revision.number)} ／ 確定日時 ${revision.finalizedAt}${revision.reason ? ` ／ 訂正理由 ${revision.reason}` : ""}`,
            ),
            values,
          );
        };
        const history = make("select");
        history.setAttribute("aria-label", "確定版の履歴");
        for (const revision of entry.revisions) {
          const option = make(
            "option",
            `Rev${String(revision.number)}${revision.id === active.id ? "（有効）" : "（旧版）"}`,
          );
          option.value = revision.id;
          history.append(option);
        }
        const show =
          entry.revisions.find(
            (revision) => revision.id === selectedRevision,
          ) ?? active;
        history.value = show.id;
        history.addEventListener("change", () => {
          const revision = entry.revisions.find(
            ({ id }) => id === history.value,
          );
          if (!revision) return;
          selectedRevision = revision.id;
          showRevision(revision);
        });
        section.append(history, details);
        showRevision(show);
      }
      if (!writable) {
        section.append(
          make(
            "p",
            "この環境では月末実績の保存・復元は無効です。標準 Edge の file:// での排他確認が必要です。",
          ),
        );
        return;
      }

      const values: MonthEndValues = structuredClone(
        entry?.draft ?? active?.values ?? emptyMonthEnd(),
      );
      const knownDebts = new Map<string, string>();
      for (const earlier of entries
        .filter((item) => item.month < month)
        .sort((a, b) => a.month.localeCompare(b.month))) {
        for (const debt of earlier.revisions.at(-1)?.values.debts ?? [])
          knownDebts.set(debt.id, debt.name);
      }
      const editing = make("fieldset");
      editing.append(make("legend", active ? "訂正用の下書き" : "下書き"));
      const field = (
        label: string,
        value: ActualValue,
        key: NumericKey,
        debtId?: string,
      ): HTMLElement => {
        const group = make("fieldset");
        group.append(make("legend", label));
        const amount = make("input");
        amount.className = "month-end-amount";
        amount.type = "number";
        amount.min = "0";
        amount.step = "1";
        amount.value = value.yen === null ? "" : String(value.yen);
        const source = make("input");
        source.className = "month-end-source";
        source.value = value.source;
        const confirmed = make("input");
        confirmed.type = "checkbox";
        confirmed.checked = value.confirmed;
        const editAmount = () => {
          value.yen = amount.validity.badInput
            ? NaN
            : amount.value === ""
              ? null
              : amount.valueAsNumber;
          value.confirmed = confirmed.checked = false;
        };
        amount.addEventListener("input", editAmount);
        source.addEventListener("input", () => {
          value.source = source.value;
          value.confirmed = confirmed.checked = false;
        });
        confirmed.addEventListener("change", () => {
          value.confirmed = confirmed.checked;
        });
        for (const [name, control] of [
          ["金額（円）", amount],
          ["出所", source],
          ["確認済み", confirmed],
        ] as const) {
          const fieldLabel = make("label", name);
          if (control === amount) {
            group.append(
              numericField(
                {
                  document,
                  input: amount,
                  key,
                  instance: JSON.stringify([owner.id, editMonth, debtId]),
                  label: label + "の金額",
                  onLocalStep: editAmount,
                  lockReason: () =>
                    !editing.isConnected ||
                    month !== editMonth ||
                    store.getSaveGeneration() !== editGeneration
                      ? "表示が更新されました。入力欄を開き直してください。"
                      : undefined,
                },
                fieldLabel,
              ),
            );
          } else {
            fieldLabel.append(control);
            group.append(fieldLabel);
          }
        }
        return group;
      };
      for (const [key, label] of actualFields)
        editing.append(field(label, values[key], `month-end-${key}`));
      const loans = make("div");
      loans.className = "month-end-loans";
      const reuse = make("select");
      reuse.setAttribute("aria-label", "過去の確定版にある借入をIDで選択");
      const newDebt = (id: string, name = "") => {
        values.debts.push({
          id,
          name,
          principal: emptyActual(),
          unpaidInterest: emptyActual(),
          accruedInterest: emptyActual(),
        });
      };
      const renderLoans = (): void => {
        loans.replaceChildren();
        const placeholder = make(
          "option",
          "過去の借入を選択（値は引き継ぎません）",
        );
        placeholder.value = "";
        reuse.replaceChildren(placeholder);
        for (const [id, name] of knownDebts) {
          if (values.debts.some((item) => item.id === id)) continue;
          const option = make("option", `${name} [${id}]`);
          option.value = id;
          reuse.append(option);
        }
        for (const debt of values.debts) {
          const group = make("fieldset");
          group.className = "month-end-loan";
          group.append(make("legend", `借入 [${debt.id}]`));
          const label = make("label", "借入先名");
          const name = make("input");
          name.value = debt.name;
          name.addEventListener("input", () => {
            debt.name = name.value;
          });
          label.append(name);
          group.append(label);
          for (const [key, title] of debtFields)
            group.append(field(title, debt[key], `month-end-${key}`, debt.id));
          const remove = make("button", "この借入を下書きから外す");
          remove.addEventListener("click", () => {
            values.debts = values.debts.filter((item) => item.id !== debt.id);
            renderLoans();
          });
          group.append(remove);
          loans.append(group);
        }
      };
      renderLoans();
      const add = make("button", "借入を追加");
      add.addEventListener("click", () => {
        newDebt(createId());
        renderLoans();
      });
      reuse.addEventListener("change", () => {
        const name = knownDebts.get(reuse.value);
        if (
          name === undefined ||
          values.debts.some((item) => item.id === reuse.value)
        )
          return;
        newDebt(reuse.value, name);
        renderLoans();
      });
      const reasonLabel = make("label", "訂正理由");
      reasonLabel.className = "month-end-reason";
      const reason = make("input");
      reasonLabel.append(reason);
      const status = make("p");
      status.id = "month-end-save-status";
      status.setAttribute("role", "status");
      const save = (finalize: boolean): void => {
        const requestedFromEditor = editing.isConnected && month === editMonth;
        editing.disabled = true;
        const change = {
          memberId: owner.id,
          month: editMonth,
          expectedActiveId: active?.id ?? null,
          values: structuredClone(values),
          ...(finalize
            ? {
                finalization: {
                  id: createId(),
                  reason: reason.value,
                  at: now(),
                },
              }
            : {}),
        };
        const finalizationId = change.finalization?.id;
        if (finalizationId) pendingFinalizations.add(finalizationId);
        void store
          .write(
            () => {
              if (!requestedFromEditor || month !== editMonth)
                throw new Error(
                  "対象年月が変わりました。表示を確認して再操作してください。",
                );
              store.dispatch({ type: "change-month-end", change });
            },
            false,
            editGeneration,
          )
          .catch((error: unknown) => {
            const message =
              error instanceof Error ? error.message : "保存できませんでした。";
            if (requestedFromEditor && month !== editMonth) {
              const subject = finalize ? "確定内容" : "下書き";
              previousSaveStatus.textContent = `${editMonth} の${subject}は保存されませんでした。${message}`;
            } else {
              const notice = status.isConnected
                ? status
                : document.getElementById("month-end-save-status");
              if (notice) notice.textContent = message;
            }
            editing.disabled = false;
          })
          .finally(() => {
            if (finalizationId) pendingFinalizations.delete(finalizationId);
          });
      };
      const draft = make("button", "下書きを保存");
      draft.addEventListener("click", () => save(false));
      const finalize = make("button", active ? "訂正版を確定" : "初版を確定");
      finalize.addEventListener("click", () => save(true));
      editing.append(loans, add, reuse);
      if (active) editing.append(reasonLabel);
      editing.append(draft, finalize, status);
      section.append(editing);
    };
    refresh();
  };
}
