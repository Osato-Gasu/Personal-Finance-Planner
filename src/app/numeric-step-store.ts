import { fileLocation } from "../data/file-storage";

export const STEP_DB = "personal-finance-planner:ui-step";
export const STEP_VERSION = 1;
export const STEP_STORE = "steps";
export const STEP_DEADLINE = 5_000;
export type Result = "saved" | "unchanged" | "failed" | "expired" | "pending";
export type Availability = "loading" | "ready" | "unavailable" | "reload";
type Listener = () => void;
type Outcome = (value: Result) => void;

export async function numericStepRoute(href: string, subtle: SubtleCrypto) {
  const url = new URL(href);
  const identity =
    url.protocol === "file:"
      ? fileLocation(href).href
      : url.protocol === "http:" || url.protocol === "https:"
        ? url.origin + url.pathname
        : undefined;
  if (!identity) throw new Error("Unsupported route");
  const bytes = await subtle.digest(
    "SHA-256",
    new TextEncoder().encode(identity),
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function storedValue(record: unknown): unknown {
  return typeof record === "object" &&
    record !== null &&
    "version" in record &&
    record.version === STEP_VERSION &&
    "value" in record
    ? record.value
    : null;
}

export class NumericStepStore {
  #db: IDBDatabase | undefined;
  #values = new Map<string, unknown>();
  #route: string | undefined;
  readonly #unconfirmed = new Set<symbol>();
  #invalidated = false;
  #closed = false;
  #phase: Availability = "loading";
  #connecting: Promise<IDBDatabase | undefined> | undefined;

  constructor(
    private readonly storage: IDBFactory,
    private readonly range: typeof IDBKeyRange,
    private readonly allowed: () => boolean,
    private readonly valid: (key: string, value: unknown) => value is number,
    private readonly notify: Listener,
    private readonly now = () => performance.now(),
  ) {}

  get phase(): Availability {
    return this.allowed() ? this.#phase : "unavailable";
  }

  get canEdit() {
    return this.phase === "ready" && this.#unconfirmed.size === 0;
  }

  get awaitingResult() {
    return this.#unconfirmed.size !== 0;
  }

  get(key: string): unknown {
    return this.#values.get(key);
  }

  #setPhase(phase: Availability) {
    this.#phase = phase;
    this.notify();
  }

  #useAllowed() {
    return !this.#closed && !this.#invalidated && this.allowed();
  }

  async load(route: Promise<string>) {
    try {
      this.#route = await route;
      if (!this.#useAllowed()) {
        this.#setPhase("unavailable");
        return;
      }
      const db = await this.#connect(false, () => this.#useAllowed());
      if (!this.#useAllowed()) return;
      if (db) this.#values = await this.#readData(db, this.#route);
      if (this.#useAllowed()) this.#setPhase("ready");
    } catch {
      if (this.#useAllowed()) this.#setPhase("unavailable");
    }
  }

  close() {
    this.#closed = true;
    this.#db?.close();
  }

  #connect(create: boolean, permitted: () => boolean) {
    if (this.#db) return Promise.resolve(this.#db);
    // A pending open belongs to the operation that started it. A later edit
    // checks its own deadline before using its result.
    if (this.#connecting) return this.#connecting;
    const connection = this.#open(create, permitted);
    this.#connecting = connection;
    void connection.then(
      () => {
        this.#connecting = undefined;
      },
      () => {
        this.#connecting = undefined;
      },
    );
    return connection;
  }

  async #open(
    create: boolean,
    permitted: () => boolean,
  ): Promise<IDBDatabase | undefined> {
    if (!("databases" in this.storage))
      throw new Error("Database listing unavailable");
    const existing = (await this.storage.databases()).find(
      (info) => info.name === STEP_DB,
    );
    if (!permitted()) throw new Error("Open no longer allowed");
    if (!existing && !create) return undefined;
    if (existing && existing.version !== STEP_VERSION)
      throw new Error("Unknown schema");
    return new Promise((resolve, reject) => {
      const request = this.storage.open(STEP_DB, STEP_VERSION);
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        reject(new Error("Blocked step database"));
      };
      request.onerror = () =>
        reject(request.error ?? new Error("Step database could not be opened"));
      request.onupgradeneeded = (event) => {
        if (
          blocked ||
          existing ||
          !create ||
          !permitted() ||
          event.oldVersion !== 0
        ) {
          request.transaction?.abort();
          return;
        }
        request.result.createObjectStore(STEP_STORE);
      };
      request.onsuccess = () => {
        const db = request.result;
        if (
          blocked ||
          !this.#useAllowed() ||
          !permitted() ||
          db.version !== STEP_VERSION ||
          db.objectStoreNames.length !== 1 ||
          !db.objectStoreNames.contains(STEP_STORE)
        ) {
          db.close();
          reject(new Error("Step database unavailable"));
          return;
        }
        db.onversionchange = () => {
          this.#invalidated = true;
          db.close();
          this.#db = undefined;
          this.#setPhase("reload");
        };
        this.#db = db;
        resolve(db);
      };
    });
  }

  #readData(db: IDBDatabase, route: string) {
    return new Promise<Map<string, unknown>>((resolve, reject) => {
      const values = new Map<string, unknown>();
      const tx = db.transaction(STEP_STORE, "readonly");
      const request = tx
        .objectStore(STEP_STORE)
        .openCursor(this.range.bound([route, ""], [route, []], false, true));
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const key: IDBValidKey = cursor.primaryKey;
        if (Array.isArray(key) && key.length === 2) {
          const item: unknown = key[1];
          if (typeof item === "string") {
            const value: unknown = cursor.value;
            values.set(item, storedValue(value));
          }
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve(values);
      tx.onabort = () =>
        reject(tx.error ?? new Error("Step settings could not be read"));
    });
  }

  edit(key: string, value: number | null, report: Outcome) {
    const expiresAt = this.now() + STEP_DEADLINE;
    const route = this.#route;
    if (
      route === undefined ||
      this.#phase !== "ready" ||
      !this.#useAllowed() ||
      this.awaitingResult ||
      !this.valid(key, value ?? 1)
    ) {
      report("failed");
      return;
    }
    let ended = false;
    let started = false;
    let expiredBeforeWrite = false;
    let unchanged = false;
    const operation = Symbol();
    let tx: IDBTransaction | undefined;
    const beforeDeadline = () => this.now() < expiresAt;
    const permitted = () => !ended && beforeDeadline() && this.#useAllowed();
    const finish = (result: Result) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      this.#unconfirmed.delete(operation);
      if (!this.#closed) {
        report(result);
        this.notify();
      }
    };
    const interrupt = () => {
      try {
        tx?.abort();
      } catch {
        /* A terminal event decides the outcome. */
      }
    };
    const timer = setTimeout(() => {
      if (started) {
        this.#unconfirmed.add(operation);

        report("pending");
        this.notify();
      } else {
        expiredBeforeWrite = true;
        finish("expired");
      }
      interrupt();
    }, STEP_DEADLINE);

    void this.#connect(value !== null, permitted)
      .then(async (db) => {
        if (!db && value !== null && permitted())
          db = await this.#connect(true, permitted);
        if (!permitted()) {
          finish(beforeDeadline() ? "failed" : "expired");
          return;
        }
        if (!db) {
          finish("unchanged");
          return;
        }
        tx = db.transaction(STEP_STORE, "readwrite");
        const currentTx = tx;
        const store = tx.objectStore(STEP_STORE);
        const id = [route, key];
        const read = store.getKey(id);
        currentTx.onabort = () =>
          finish(expiredBeforeWrite ? "expired" : "failed");
        currentTx.oncomplete = () => {
          if (started) {
            if (value === null) this.#values.delete(key);
            else this.#values.set(key, value);
            finish("saved");
          } else if (unchanged) {
            // An earlier tab may have removed this override. Refresh only
            // this tab's cache, after the read-only-in-effect transaction ends.
            this.#values.delete(key);
            finish("unchanged");
          } else finish("failed");
        };
        read.onsuccess = () => {
          if (!permitted() || this.awaitingResult) {
            expiredBeforeWrite = !beforeDeadline();
            interrupt();
            return;
          }
          const existing = read.result;
          // Old or invalid values are never used as inputs to a write. An
          // explicit reset removes that one record, even if its value is invalid.
          if (value === null && existing === undefined) {
            unchanged = true;
            return;
          }
          try {
            if (value === null) store.delete(id);
            else store.put({ version: STEP_VERSION, value }, id);
            started = true;
          } catch {
            interrupt();
          }
        };
      })
      .catch(() => finish(beforeDeadline() ? "failed" : "expired"));
  }
}
