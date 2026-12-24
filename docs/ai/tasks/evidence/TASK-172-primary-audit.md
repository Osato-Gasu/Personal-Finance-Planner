# TASK-172 観測・一次監査証跡

基点: db5aec01c877cd9dc8ad8d3878856ed292951882。合成データのみ。一次監査は gpt-6.2-sol / ultra を指定して依頼（バックエンドの実モデル・実負荷は未検証）。以下の監査本文と再照合は原文。

# TASK-172 一次監査（独立・6観点）

監査対象：TASK-172 DRAFT、Main `db5aec01c877cd9dc8ad8d3878856ed292951882`、合成観測ログ・試験コード。読み取りのみ。監査側でブラウザの実行・製品変更・GitHub書き込みはしていない。

**指摘：必須4、任意1。現時点ではDRAFT。VM実ブラウザの基点観測は未実施で、「不再現」ではない。**

1. **スコープと実測の根拠**  
   M1をTASK-171に残し、M2/M3を同じ利用者世代・オリジンの複数タブへ限定した点は妥当。`probe.ndjson` の4行では、M2の両順序で後書きだけが残り、`conflicts:[]`。M3の両順序で先書きが旧値に戻る。これは実コントローラ＋メモリバックエンドでの基点観測に限られる。既存40件の合格とも区別されている。  
   **必須 M1：** 先行観測で再現した「競合の登録前に一方の値が消える」窓と、独立レビューの「作られた選択肢の一部が消える」窓を同一視しない。基点試験には、同一項目で競合候補が複数作られたことを観測してから、遅延した他タブ書込みまたは再読込を解放し、選択前後の候補集合を比較するケースを別行で置く。候補が生成されなければ、その未到達を記録し「候補消失は不再現」としない。根拠：`probe.ndjson` は全行が競合0件、`controller.ts:620–657` の競合再評価はpath単位。

2. **競合と勝者決定**  
   未解決時に勝者を決めず、候補集合・共有世代に対する最初の有効な選択だけを採用する方針は妥当。  
   **必須 M2：** 比較元世代の用途を明文化する。Aの値をBが受領・表示した上で変更したBは通常の後続編集、Aを見ていないBとAの同じ比較元からの異なる変更は競合とする。値が一度変わった後に元と同額へ戻った場合も、比較元や編集IDを失って値一致だけで既存候補や明示編集を消さない。各ケースを試験で区別する。現行UI・解決処理は `sync.ts:928–958` と `controller.ts:1219–1256` の二択なので、候補数が増えたときも全候補へ到達できることが受入上必要。  
   **任意 O1：** A/B/サーバーおよび三つ目のタブの対照も各候補の採用を別fixtureで通し、候補の表示だけでなく最終値まで照合する。

3. **永続化と排他**  
   IndexedDBで読み取り・差分反映・共有世代を同時に確定し、通知を正本としない点は妥当。  
   **必須 M3：** 排他の適用先を編集・手動解決だけでなく、通知再読込、再照合、送信準備、送信結果反映の全書込み経路に広げる。通知未受領のAは、共有ストアにBの競合や新世代が成立した後に古い内容を新規送信できない。送信許可／操作IDの永続化と競合成立の順序を定義し、先に許可され既に送信された操作の遅延応答は、その操作だけに照合して後続編集・候補・送信待ちを巻き戻さない。通信完了まで保存を止める必要はない。根拠：`controller.ts:1705–1775` の送信排他と結果保存は各タブの見え方に依存し、通知遅延の対照では旧タブが共有競合を未認識のままになり得る。  
   **必須 M4：** 初回DB移行は、新旧版タブが同時に開いている場合を明文化する。旧版には共有版比較がないため、旧版の遅延書込みと更新後の新規書込みが併存できない門を置く。旧接続で移行が止まる間は正本を変更せず、再読込等の必要操作を受付前に示し、すでに受理・永続化した編集を保持する。`idb-store.ts:124–149,182–224` が根拠。新版タブ→旧タブ遅延書込み、移行ブロック→再読込→復元を対照に含める。

4. **TASK-171との干渉**  
   レコード形式・取り込み規則・未確定メタデータは範囲外で妥当。共有世代の保護は結果不明の送信を確定扱いにする理由にならない。171の凍結中は既存経路に譲り、取り込みとの同時確定を対照にする現在の境界を維持する。M3・M4の反映で凍結回避や保留レコードの直接変更を認めないこと。

5. **試験と合否**  
   想定結果を固定した合成VM試験、両保存順序、閉じ直し、通知順変化、中断、失効を分けた点は妥当。ログの「4 passed」は観測プローブ完走で、製品の保護合格ではない。M1の追加対照は修正前にも実施し、通常操作と順序固定を別計数する。VM上の実UI・IndexedDB・Web Locks・BroadcastChannel、合成サーバーまでの結果を別記し、実データや本番アクセスを使わない。

6. **引き渡し**  
   先行観測の生出力と再現コード、DRAFTを設計成果として分ける点は妥当。専用試験VMでの無改変基点観測と設計反映、独立設計レビュー、本人の実装GOを未完了の門として残す。TASK-171の再入力案内ブロッカーは変更しない。今回の監査結果を実装承認、READY、配備合格に読み替えない。

# TASK-172 一次監査・差分再照合

当初指摘の**必須残0・任意残0**。下記の反映を修正版DRAFTで確認した。

- 必須1：競合が登録される前の上書きと、既に表示された候補の消失を分離。候補を生成できなかった場合も不再現とは扱わない。
- 必須2：先の編集を見た上での後続編集、同一基点の競合、元と同額に戻す明示編集を分離。全候補を選択可能にした。
- 必須3：送信準備・応答を含む書込みを共有世代で保護。通知なしの古い送信と、既送信操作の遅延応答を区別した。
- 必須4：旧版の書込みを遮断できるまで移行を保留。旧版の遅延書込み拒否と、移行からの復元を対照にした。
- 任意1：A/B＋別端末、3タブで、候補ごとの選択を独立したfixtureで確認する。

記録上の補足：無改変Mainの `ConflictItem` には安定IDがない。基点観測は取得可能なpath・由来・値・比較元版を記録し、安定IDは修正候補で照合する。

一次監査はDRAFTの文書照合のみ。専用VM実ブラウザの基点観測は未測であり、DRAFTの設計枝への登録可否とREADY判断は別。合成2タブの基点観測と設計への追記、独立設計レビュー、本人の実装GOが残る。

## 先行観測（ブラウザではない）

Node 24.24.0、npm 11.21.3。初回 npm ci は既定キャッシュ作成失敗 ENOENT・終了254。作業領域内キャッシュで再試行（npm ci --cache ../npm-cache）は終了0。観測プローブの初期2試行は待ち合わせに到達できず、各4件タイムアウト・終了1。保存直前に待ち合わせ、両コントローラを初期状態で揃えてから再実行。以下は最終実行の生出力。観測4件完走は製品保護の合格ではない。既存単体も実ブラウザの代用ではない。

```text
$ npm test -- tests/local-first-controller.test.ts tests/local-first-idb-tabs.test.ts
npm warn Unknown env config "http-proxy". This will stop working in the next major version of npm. See `npm help npmrc` for supported config options.

> personal-finance-planner@0.1.0 test
> vitest run tests/local-first-controller.test.ts tests/local-first-idb-tabs.test.ts


 RUN  v4.1.12 /tmp/Development/work/Personal-Finance-Planner/TASK-172/checkout


 Test Files  2 passed (2)
      Tests  40 passed (40)
   Start at  16:07:03
   Duration  5.13s (transform 731ms, setup 0ms, import 892ms, tests 4.22s, environment 0ms)

npm notice
npm notice New major version of npm available! 11.21.3 -> 12.2.3
npm notice Changelog: https://github.com/npm/cli/releases/tag/v12.2.3
npm notice To update run: npm install -g npm@12.2.3
npm notice
$ npm test -- tests/m23-observation.test.ts
npm warn Unknown env config "http-proxy". This will stop working in the next major version of npm. See `npm help npmrc` for supported config options.

> personal-finance-planner@0.1.0 test
> vitest run tests/m23-observation.test.ts


 RUN  v4.1.12 /tmp/Development/work/Personal-Finance-Planner/TASK-172/checkout


 Test Files  1 passed (1)
      Tests  4 passed (4)
   Start at  16:08:09
   Duration  994ms (transform 607ms, setup 0ms, import 746ms, tests 30ms, environment 0ms)

$ cat ../probe.ndjson
{"sameField":true,"first":"A","before":{"base":110000,"allowance":20000,"conflicts":[]},"after":{"base":120000,"allowance":20000,"conflicts":[]}}
{"sameField":true,"first":"B","before":{"base":120000,"allowance":20000,"conflicts":[]},"after":{"base":110000,"allowance":20000,"conflicts":[]}}
{"sameField":false,"first":"A","before":{"base":110000,"allowance":20000,"conflicts":[]},"after":{"base":100000,"allowance":25000,"conflicts":[]}}
{"sameField":false,"first":"B","before":{"base":100000,"allowance":25000,"conflicts":[]},"after":{"base":110000,"allowance":20000,"conflicts":[]}}
```

## 先行観測コード（合成・実行したもの。製品差分に含めない）

無改変Mainの使い捨て作業ツリーにだけ tests/m23-observation.test.ts として置く。

```ts
import { appendFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyDomainDiffsToAppState } from "../src/sync/diff-api";
import {
  appStateToLocalFirstDocument,
  createHttpDiffTransport,
  LocalFirstController,
  type ConflictReport,
  type LocalFirstEscalation,
} from "../src/app/web/local-first/controller";
import {
  createIndexedDbBackend,
  MemoryLocalFirstBackend,
} from "../src/app/web/local-first/idb-store";
import type {
  OutboxSendOutcome,
  OutboxTransport,
} from "../src/app/web/local-first/outbox";
import type { ConflictItem } from "../src/app/web/local-first/types";
import { syntheticHistory } from "./fixtures/migration";
import type { PayrollPlan } from "../src/domain/payroll";
import {
  exchange,
  forget,
  invalidation,
  SessionChanged,
} from "../src/sync/client";

function makeSamplePlan(id = "plan-1", baseMonthlyYen = 350000): PayrollPlan {
  return {
    id,
    memberId: "member-self",
    targetYear: 2026,
    active: true,
    baseMonthlyYen,
    taxableAllowanceMonthlyYen: 20000,
    averageMonthlyOvertimeMinutes: 600,
    scheduledMonthlyMinutes: 9600,
    overtimeRateBasisPoints: 12500,
    monthlyNonTaxableCommutingYen: 0,
    commutingFuelEstimate: {
      averageWorkdaysPerMonthTenths: 200,
      roundTripDistanceKmTenths: 100,
      fuelEfficiencyKmPerLiterTenths: 150,
      gasolinePriceYenPerLiter: 170,
    },
    commutingAllowanceMode: "none",
    nonTaxableCommutingAllowanceYenPerWorkday: 0,
    bonuses: [],
  };
}

function makeFakeTransport(
  impl?: Partial<OutboxTransport>,
): OutboxTransport & { sentOps: unknown[] } {
  const sentOps: unknown[] = [];
  let rev = 1;
  return {
    sentOps,
    async send(op) {
      sentOps.push(op);
      if (impl?.send) return impl.send(op);
      rev += 1;
      return Promise.resolve({ kind: "confirmed", newRevision: rev });
    },
    async checkOperation(operationId) {
      if (impl?.checkOperation) return impl.checkOperation(operationId);
      return Promise.resolve({ found: false });
    },
  };
}


describe("M2/M3 preliminary: actual controllers, shared memory backend, delayed peer notification", () => {
 for (const sameField of [true,false]) for (const aFirst of [true,false]) {
  it(`sameField=${sameField}, firstCommit=${aFirst?'A':'B'}`,async () => {
   const backend = new MemoryLocalFirstBackend();
   const noChannel = () => ({postMessage() {}, subscribe() {return () => {};}, close() {}});
   let armed = false;
   const read = { A: Promise.withResolvers<void>(), B: Promise.withResolvers<void>() };
   const release = { A: Promise.withResolvers<void>(), B: Promise.withResolvers<void>() };
   const makeTab = (name: 'A'|'B') => new LocalFirstController({
      backend: {
        readAll: backend.readAll.bind(backend),
        writeAtomic: async (...args) => { if (armed) { console.log('write',name); read[name].resolve(); await release[name].promise; } return backend.writeAtomic(...args); },
        clear: backend.clear.bind(backend),
      },
      transport: makeFakeTransport(),
      channel: noChannel(),
      locks: {async tryExclusive(){return {acquired:false as const};}},
   });
   const A=makeTab('A'), B=makeTab('B');
   try {
    const seed=syntheticHistory(), plan=makeSamplePlan('p1',100000);
    seed.payrollPlans=[plan];
    await A.reconcileServerState(1,seed);
    await B.reconcileServerState(1,seed); await A.hydrateFromLocal(); await B.hydrateFromLocal();
    A.applyPayrollEdit({...plan,baseMonthlyYen:110000},'text-or-number');
    B.applyPayrollEdit(sameField?{...plan,baseMonthlyYen:120000}:{...plan,taxableAllowanceMonthlyYen:25000},'text-or-number');
    console.log('applied', A.hasPendingEdits(), B.hasPendingEdits()); armed=true;
    const fa=A.flushNow(), fb=B.flushNow();
    await Promise.all([read.A.promise,read.B.promise]);
    const first=aFirst?'A':'B', second=aFirst?'B':'A';
    release[first].resolve(); await (aFirst?fa:fb);
    const before = await backend.readAll();
    release[second].resolve(); await (aFirst?fb:fa);
    const after = await backend.readAll();
    const take = (s:typeof after) => {
      const plan=s?.localState.actuals.payroll.p1;
      return {base:plan?.baseMonthlyYen,allowance:plan?.taxableAllowanceMonthlyYen,conflicts:s?.syncMeta.pendingConflicts?.map(c=>[c.local,c.remote])??[]};
    };
    appendFileSync("../probe.ndjson",JSON.stringify({sameField,first,before:take(before),after:take(after)})+"\n");
   } finally { A.dispose(); B.dispose(); }
  },3000);
 }
});
```
