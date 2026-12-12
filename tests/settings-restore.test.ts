import { describe, expect, it, vi } from "vitest";
import { Store } from "../src/app/store";
import type { WriteGate } from "../src/data/file-storage";
import { StorageRepository } from "../src/data/storage-repository";
import { createSettingsRenderer } from "../src/modules/settings/settings-view";
import { createFixtureState } from "./fixtures/state";

type TestFile = Pick<File, "size" | "arrayBuffer">;

class TestElement extends EventTarget {
  children: TestElement[] = [];
  readonly dataset: Record<string, string> = {};
  readonly attrs = new Map<string, string>();
  name = "";
  textContent = "";
  className = "";
  files: TestFile[] = [];

  append(...children: TestElement[]) {
    this.children.push(...children);
  }

  setAttribute(key: string, value: string) {
    this.attrs.set(key, value);
  }

  find(match: (element: TestElement) => boolean): TestElement | undefined {
    if (match(this)) return this;
    for (const child of this.children) {
      const found = child.find(match);
      if (found) return found;
    }
  }
}

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing settings control");
  return value;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function setup(writeGate?: WriteGate, getReferenceDate = () => "2026-12-11") {
  const storage = new Map<string, string>();
  const write = vi.fn((key: string, value: string) => storage.set(key, value));
  const repository = new StorageRepository({
    getItem: (key) => storage.get(key) ?? null,
    setItem: write,
    removeItem: (key) => storage.delete(key),
  });
  const initial = createFixtureState();
  required(initial.members[0]).displayName = "既存の人物";
  repository.save(initial);
  write.mockClear();
  const now = () => "2026-12-11T00:00:00Z";
  const store = new Store(initial, repository, now, writeGate);
  const main = new TestElement();
  const document = {
    createElement: () => new TestElement(),
  } as unknown as Document;
  const requestRender = () => {
    main.children = [];
    render(main as unknown as HTMLElement);
  };
  const render = createSettingsRenderer({
    document,
    store,
    repository,
    download: vi.fn(),
    now,
    getReferenceDate,
    requestRender,
  });
  store.subscribe(requestRender);
  requestRender();
  const text = (value: string) => main.find((el) => el.textContent === value);
  return {
    write,
    store,
    repository,
    text,
    rerender: requestRender,
    preview: () => main.find((el) => el.className === "import-preview"),
    confirm: () => text("確認して復元"),
    cancel: () => required(text("復元をキャンセル")),
    alert: () => main.find((el) => el.attrs.get("role") === "alert"),
    select(name: string) {
      const state = createFixtureState();
      required(state.members[0]).displayName = name;
      const bytes = new TextEncoder().encode(repository.export(state));
      const read = deferred<ArrayBuffer>();
      const input = required(main.find((el) => el.name === "backup-import"));
      input.files = [{ size: bytes.length, arrayBuffer: () => read.promise }];
      input.dispatchEvent(new Event("change"));
      return async (result: "success" | "failure" = "success") => {
        if (result === "success") read.resolve(bytes.buffer);
        else read.reject(new Error(`読取失敗 ${name}`));
        await read.promise.catch(() => undefined);
      };
    },
  };
}

function click(element: TestElement) {
  element.dispatchEvent(new Event("click"));
}

it("resumes ordinary backup reminders exactly seven days after dismissal", async () => {
  let date = "2026-12-28";
  const ui = setup(undefined, () => date);
  const warning =
    "バックアップをまだ保存していません。設定画面からJSONを保存してください。";
  expect(ui.text(warning)).toBeDefined();
  click(required(ui.text("7日間通知しない")));
  await vi.waitFor(() => expect(ui.text(warning)).toBeUndefined());
  expect(ui.repository.load()?.backup).toMatchObject({
    reminderDismissedUntil: "2027-01-04T00:00:00.000Z",
    lastExportedAt: null,
  });
  date = "2027-01-03";
  ui.rerender();
  expect(ui.text(warning)).toBeUndefined();
  date = "2027-01-04";
  ui.rerender();
  expect(ui.text(warning)).toBeDefined();
  await ui.store.dispatchFromUi({
    type: "record-export-success",
    at: "2027-01-04T00:00:00.000Z",
  });
  expect(ui.text("バックアップ期限内です。")).toBeDefined();
});
describe("settings backup restore selection", () => {
  it("retires the A preview immediately when B is selected and binds confirmation to B", async () => {
    const ui = setup();
    await ui.select("人物A")();
    const oldConfirm = required(ui.confirm());
    const finishB = ui.select("人物B");
    click(oldConfirm);
    expect(ui.write).not.toHaveBeenCalled();
    expect(ui.preview()).toBeUndefined();
    await finishB();
    click(oldConfirm);
    expect(ui.write).not.toHaveBeenCalled();
    click(required(ui.confirm()));
    expect(ui.write).toHaveBeenCalledTimes(1);
    expect(ui.store.getState().members[0]?.displayName).toBe("人物B");
    expect(ui.repository.load()?.members[0]?.displayName).toBe("人物B");
  });

  it.each(["success", "failure"] as const)(
    "ignores stale A %s after B becomes the preview",
    async (result) => {
      const ui = setup();
      const finishA = ui.select("人物A");
      await ui.select("人物B")();
      const bPreview = required(ui.preview());
      expect(bPreview.children[0]?.textContent).toContain("人物B");
      await finishA(result);
      expect(ui.preview()).toBe(bPreview);
      expect(ui.alert()).toBeUndefined();
      expect(ui.write).not.toHaveBeenCalled();
      click(required(ui.confirm()));
      expect(ui.repository.load()?.members[0]?.displayName).toBe("人物B");
    },
  );

  it("does not revive A after cancellation of the B preview", async () => {
    const ui = setup();
    const finishA = ui.select("人物A");
    await ui.select("人物B")();
    click(ui.cancel());
    await finishA();
    expect(ui.confirm()).toBeUndefined();
    expect(ui.preview()).toBeUndefined();
    expect(ui.write).not.toHaveBeenCalled();
    expect(ui.repository.load()?.members[0]?.displayName).toBe("既存の人物");
  });

  it("allows cancelling the latest selection while its file is still loading", async () => {
    const ui = setup();
    const finish = ui.select("人物A");
    click(ui.cancel());
    await finish();
    expect(ui.preview()).toBeUndefined();
    expect(ui.write).not.toHaveBeenCalled();
  });

  it("keeps the latest read error and does not make a prior file restorable", async () => {
    const ui = setup();
    const finishA = ui.select("人物A");
    await ui.select("人物B")("failure");
    await finishA();
    expect(ui.alert()?.textContent).toBe("読取失敗 人物B");
    expect(ui.confirm()).toBeUndefined();
    expect(ui.write).not.toHaveBeenCalled();
  });

  it("checks the selection again when the queued confirmation obtains its write gate", async () => {
    const gate = deferred<undefined>();
    const ui = setup(async (write) => {
      await gate.promise;
      return write();
    });
    await ui.select("人物A")();
    click(required(ui.confirm()));
    // An unrelated rerender can replace the disabled file input while the gate waits.
    ui.rerender();
    const finishB = ui.select("人物B");
    gate.resolve(undefined);
    await vi.waitFor(() => expect(ui.store.isWritePending()).toBe(false));
    expect(ui.write).not.toHaveBeenCalled();
    await finishB();
    expect(ui.preview()?.children[0]?.textContent).toContain("人物B");
  });
});
