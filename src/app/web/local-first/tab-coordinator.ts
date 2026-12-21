export const TAB_CHANNEL_NAME = "pfp-local-first-sync";
export const SENDER_LOCK_NAME = "pfp-local-first-sender";

export interface TabMessage {
  type: "state-updated";
  senderTabId: string;
  at: string;
}

export interface ChannelAdapter {
  postMessage(message: TabMessage): void;
  subscribe(listener: (message: TabMessage) => void): () => void;
  close(): void;
}

export interface LockAdapter {
  /**
   * Attempts to run `task` exclusively as the single server-sending tab.
   * Returns `{ acquired: false }` immediately when another tab holds the lock.
   */
  tryExclusive<T>(
    name: string,
    task: () => Promise<T>,
  ): Promise<{ acquired: true; value: T } | { acquired: false }>;
}

/**
 * Pure multi-tab coordinator:
 * - Broadcasts local changes so sibling tabs immediately reload from IndexedDB.
 * - Elects a single sender tab via Web Locks API so only 1 tab sends to server.
 */
export class TabCoordinator {
  readonly #tabId: string;
  readonly #channel: ChannelAdapter;
  readonly #locks: LockAdapter;
  readonly #now: () => string;

  constructor(options: {
    tabId: string;
    channel: ChannelAdapter;
    locks: LockAdapter;
    now?: () => string;
  }) {
    this.#tabId = options.tabId;
    this.#channel = options.channel;
    this.#locks = options.locks;
    this.#now = options.now ?? (() => new Date().toISOString());
  }

  broadcastUpdate(): void {
    this.#channel.postMessage({
      type: "state-updated",
      senderTabId: this.#tabId,
      at: this.#now(),
    });
  }

  onRemoteTabUpdate(listener: (message: TabMessage) => void): () => void {
    return this.#channel.subscribe((message) => {
      if (message.senderTabId === this.#tabId) return;
      listener(message);
    });
  }

  runAsSender<T>(
    task: () => Promise<T>,
  ): Promise<{ acquired: true; value: T } | { acquired: false }> {
    return this.#locks.tryExclusive(SENDER_LOCK_NAME, task);
  }

  close(): void {
    this.#channel.close();
  }
}

export function createBrowserLockAdapter(locks: LockManager): LockAdapter {
  return {
    tryExclusive<T>(name: string, task: () => Promise<T>) {
      return locks.request(
        name,
        { ifAvailable: true },
        async (
          lock: Lock | null,
        ): Promise<{ acquired: true; value: T } | { acquired: false }> => {
          if (lock === null) return { acquired: false };
          return { acquired: true, value: await task() };
        },
      );
    },
  };
}

export function createBrowserChannelAdapter(
  name = TAB_CHANNEL_NAME,
): ChannelAdapter {
  const channel = new BroadcastChannel(name);
  return {
    postMessage: (message) => channel.postMessage(message),
    subscribe: (listener) => {
      const handler = (event: MessageEvent<TabMessage>) => {
        listener(event.data);
      };
      channel.addEventListener("message", handler);
      return () => channel.removeEventListener("message", handler);
    },
    close: () => channel.close(),
  };
}
