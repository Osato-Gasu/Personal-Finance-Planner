import { needsSocialInsuranceRepair } from "../domain/take-home-plan";
import type { CurrentTakeHomeOptions } from "../domain/take-home-current-context";
import {
  cloneState,
  deepFreeze,
  reduceState,
  validateAppState,
  type AppAction,
  type AppState,
} from "../domain/state";
import { assertBudgetCalculable } from "../domain/budget";
import type { WriteGate } from "../data/file-storage";

export type StoreListener = (state: Readonly<AppState>) => void;
export type Selector<T> = (state: Readonly<AppState>) => T;

export interface StateWriter {
  save(state: AppState, explicitTakeHomeRepair?: boolean): void;
}

export class BudgetDateChanged extends Error {
  constructor(readonly currentDate: string) {
    super(
      "基準日が変わりました。入力は保存していません。金額を確認してもう一度操作してください。",
    );
  }
}
export class Store {
  readonly #writer: StateWriter | undefined;
  readonly #listeners = new Set<StoreListener>();
  #state: Readonly<AppState>;
  #generation = 0;
  #pendingWrites = 0;
  #staging: { next?: AppState } | undefined;

  readonly #now: () => string;

  constructor(
    initialState: AppState,
    writer?: StateWriter,
    now = () => new Date().toISOString(),
    private readonly writeGate?: WriteGate,
    private readonly deferPublish = false,
    private readonly trustedSavedState = false,
    private readonly getReferenceDate?: () => string,
    private readonly visibleState?: (
      state: Readonly<AppState>,
    ) => Readonly<AppState>,
    private readonly takeHomeOptions?: CurrentTakeHomeOptions,
  ) {
    validateAppState(
      initialState,
      trustedSavedState ? "preserve-saved-pair" : "strict",
    );
    this.#state = deepFreeze(cloneState(initialState));
    this.#writer = writer;
    this.#now = now;
  }

  getState(): Readonly<AppState> {
    const state = this.#staging?.next ?? this.#state;
    return this.visibleState?.(state) ?? state;
  }

  getSaveGeneration(): number {
    return this.#generation;
  }

  isWritePending(): boolean {
    return this.#pendingWrites !== 0;
  }

  async write<T>(
    operation: () => T,
    useLatest = false,
    expectedGeneration = this.#generation,
    immediate = false,
  ): Promise<T> {
    const guarded = () => {
      if (!useLatest && this.#generation !== expectedGeneration)
        throw new Error(
          "保存内容が変更されました。表示を確認して再操作してください。",
        );
      return operation();
    };
    this.#pendingWrites += 1;
    try {
      if (!this.writeGate) return guarded();
      if (!this.deferPublish) return await this.writeGate(guarded, immediate);
      const pending: { next?: AppState } = {};
      const result = await this.writeGate(() => {
        this.#staging = pending;
        try {
          return guarded();
        } finally {
          this.#staging = undefined;
        }
      }, immediate);
      if (pending.next) this.#publish(pending.next);
      return result;
    } finally {
      this.#pendingWrites -= 1;
    }
  }

  dispatchFromUi(
    action: AppAction,
    editGeneration = this.#generation,
    immediate = false,
    displayDate?: string,
  ): Promise<void> {
    return this.write(
      () => this.dispatch(action, displayDate),
      false,
      editGeneration,
      immediate,
    );
  }

  dispatch(action: AppAction, displayDate?: string): void {
    const checkBudget =
      action.type !== "navigate" &&
      action.type !== "rename-member" &&
      action.type !== "move-category" &&
      action.type !== "set-budget-order";
    const date = checkBudget
      ? (this.getReferenceDate?.() ?? displayDate ?? null)
      : null;
    const linkDate =
      action.type === "unlink-income" ||
      action.type === "link-budget-income-to-take-home-plan"
        ? action.referenceDate
        : undefined;
    if (
      date !== null &&
      ((displayDate !== undefined && displayDate !== date) ||
        (linkDate !== undefined && linkDate !== date))
    )
      throw new BudgetDateChanged(date);
    const next = reduceState(
      cloneState(this.#staging?.next ?? this.#state),
      action,
      this.takeHomeOptions,
    );
    if (
      action.type === "navigate" &&
      next.takeHomePlans.some(needsSocialInsuranceRepair)
    ) {
      this.#publish(next);
      return;
    }
    next.backup.lastSuccessfulSaveAt = this.#now();
    validateAppState(
      next,
      this.trustedSavedState ? "preserve-saved-pair" : "strict",
    );
    if (checkBudget) assertBudgetCalculable(next, date);
    if (action.type === "repair-take-home-social-insurance")
      this.#writer?.save(next, true);
    else this.#writer?.save(next);
    this.#publish(next);
  }

  subscribe(listener: StoreListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  select<T>(selector: Selector<T>): T {
    return selector(this.#state);
  }

  replaceCommittedState(state: AppState): void {
    validateAppState(state);
    this.#publish(state);
  }

  #publish(state: AppState): void {
    if (this.#staging) {
      this.#staging.next = state;
      return;
    }
    this.#generation += 1;
    this.#state = deepFreeze(cloneState(state));
    for (const listener of this.#listeners) listener(this.#state);
  }
}
