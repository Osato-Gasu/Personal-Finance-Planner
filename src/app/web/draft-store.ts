import type { PayrollPlan } from "../../domain/payroll";
import type { AppState } from "../../domain/state";

export type DraftScope = "payroll";

export interface CommittedSnapshot {
  revision: number;
  state: AppState;
}

export interface DraftPatch {
  payroll?: PayrollPlan;
}

export interface DraftStoreState {
  committed: CommittedSnapshot | null;
  draft: DraftPatch;
  baseRevision: number | null;
  conflict: boolean;
}

/**
 * Purely merges the uncommitted Draft patch onto the Committed snapshot.
 * Never mutates either input. Downstream values (take-home, budget, summaries)
 * are always derived from the merged AppState via pure domain functions.
 */
export function mergeCommittedAndDraft(
  committed: AppState,
  draft: DraftPatch,
): AppState {
  if (!draft.payroll) return committed;
  const nextPlan = draft.payroll;
  const exists = committed.payrollPlans.some((p) => p.id === nextPlan.id);
  const payrollPlans = exists
    ? committed.payrollPlans.map((p) => (p.id === nextPlan.id ? nextPlan : p))
    : [...committed.payrollPlans, nextPlan];
  return { ...committed, payrollPlans };
}

export function activeDraftScopes(draft: DraftPatch): readonly DraftScope[] {
  const scopes: DraftScope[] = [];
  if (draft.payroll) scopes.push("payroll");
  return scopes;
}

export function hasActiveDraft(draft: DraftPatch): boolean {
  return draft.payroll !== undefined;
}

export class SharedDraftStore {
  #committed: CommittedSnapshot | null = null;
  #draft: DraftPatch = {};
  #baseRevision: number | null = null;
  #conflict = false;
  readonly #listeners = new Set<() => void>();

  snapshot(): DraftStoreState {
    return {
      committed: this.#committed,
      draft: this.#draft,
      baseRevision: this.#baseRevision,
      conflict: this.#conflict,
    };
  }

  committed(): CommittedSnapshot | null {
    return this.#committed;
  }

  draft(): DraftPatch {
    return this.#draft;
  }

  hasDraft(): boolean {
    return hasActiveDraft(this.#draft);
  }

  hasConflict(): boolean {
    return this.#conflict;
  }

  scopes(): readonly DraftScope[] {
    return activeDraftScopes(this.#draft);
  }

  /**
   * Returns the effective AppState for display (Committed merged with Draft).
   * Returns null before the first committed snapshot is loaded.
   */
  effectiveState(): AppState | null {
    if (!this.#committed) return null;
    return mergeCommittedAndDraft(this.#committed.state, this.#draft);
  }

  /**
   * Updates Committed from GET /api/state WITHOUT wiping an existing Draft.
   * If a Draft exists and the server revision moved ahead of draft baseRevision,
   * marks conflict = true so the UI warns instead of silently overwriting.
   */
  setCommitted(revision: number, state: AppState): void {
    this.#committed = { revision, state };
    if (this.hasDraft() && this.#baseRevision !== null) {
      this.#conflict = revision > this.#baseRevision;
    } else {
      this.#baseRevision = revision;
      this.#conflict = false;
    }
    this.#emit();
  }

  /**
   * Sets or updates the validated payroll Draft patch.
   * Keeps baseRevision locked to the revision when drafting began.
   */
  setPayrollDraft(plan: PayrollPlan): void {
    if (!this.#committed) return;
    if (!this.hasDraft()) {
      this.#baseRevision = this.#committed.revision;
      this.#conflict = false;
    }
    this.#draft = { ...this.#draft, payroll: plan };
    this.#emit();
  }

  /**
   * Clears Draft ONLY after a save is confirmed with the new server revision.
   */
  confirmSave(newRevision: number, newState: AppState): void {
    this.#committed = { revision: newRevision, state: newState };
    this.#draft = {};
    this.#baseRevision = newRevision;
    this.#conflict = false;
    this.#emit();
  }

  /**
   * Explicitly discards all uncommitted drafts and clears any conflict flag.
   */
  discard(): void {
    this.#draft = {};
    this.#baseRevision = this.#committed?.revision ?? null;
    this.#conflict = false;
    this.#emit();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(): void {
    for (const listener of this.#listeners) listener();
  }
}
