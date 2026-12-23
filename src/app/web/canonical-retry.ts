/** Re-reads the canonical state at a widening interval while it is outdated. */
export function createCanonicalRetry(options: {
  outdated: () => boolean;
  revoked: () => boolean;
  refresh: () => void;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let delayMs = 1500;
  let after: (() => void) | undefined;
  function schedule() {
    if (!options.outdated() || options.revoked()) {
      delayMs = 1500;
      const show = after;
      after = undefined;
      if (!options.revoked()) show?.();
      return;
    }
    if (timer !== undefined) return;
    timer = globalThis.setTimeout(() => {
      timer = undefined;
      if (options.outdated()) options.refresh();
      else schedule();
    }, delayMs);
    delayMs = Math.min(delayMs * 2, 30000);
  }
  return {
    schedule,
    /** Runs `show` once a later schedule() finds nothing left to re-read. */
    whenSettled(show: () => void) {
      after = show;
    },
    /** Settled by a normal screen load: the next lost result starts afresh. */
    finish() {
      globalThis.clearTimeout(timer);
      timer = undefined;
      delayMs = 1500;
      after = undefined;
    },
  };
}
