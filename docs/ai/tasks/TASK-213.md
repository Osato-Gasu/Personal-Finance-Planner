---
schema: 1
id: TASK-213
title: 手取り月額の下流連携修正（初期状態で家計簿・貯金表・ホームが『未計算』になる製品バグ）
kind: fix
status: IN_PROGRESS
mode: standard
risk: high
owner:
branch: work/TASK-213
touches_paths: ["src/modules/take-home/take-home-sync-layout.ts","src/modules/initial-projection.ts","src/domain/linked-value.ts","src/domain/budget.ts","src/app/web/plan-display.ts","src/app/web/savings-view.ts","src/app/web/home-view.ts","tools/test-web.mjs","tools/test-upstream-web.mjs","tools/test-budget-layout-web.mjs"]
verification: PENDING
runtime: PENDING
ci: PENDING
next_action: 実装セッション（Sol/High, full-access）で手取り月額の下流連携修正およびホーム「配分後貯金額」の初期値連携を切り分け・修正し、全必須ゲートを実行する。
shared: 971b7aa2bfbd0c268278f0a2c7d99c476e57b066
---
## Requirements

現行 Main（土台 `origin/main` `d7474dafe616e49835dfc89c12124097171462f6`）で、まっさらな初期状態（シード条件：空台帳および履歴付き合成台帳）のとき、手取りの月額が下流の収入計算へ渡っておらず、家計簿・貯金表・ホームに「未計算」が再現する製品バグを修正する。

### 変更対象（許可範囲）

1. **手取り月額が下流の収入計算へ渡る連携の1点**
   - 既定方針（裁定済み）：概算の初期値は初回表示から正式な値として下流へ流れる。状態表示や試用／正式の門は作らない。
2. **範囲追加：ホーム「配分後貯金額」の初期値連携の切り分け・解消**
   - 生活費が初期値のままだと、ホームの「配分後貯金額」にも「未計算」が残る（`monthlyHomeAllocation()` が `budget.provisional` で `null` を返している）。
   - 手取りの引き渡しと同じ根（初期値が下流へ渡っていない／試用・暫定の門で止めている）であれば一緒に解消する。別の根だった場合は勝手に範囲を広げず切り分け結果を報告する。

### やらないこと

- 上記以外の機能・画面の変更（R-48 の見た目差分、ホーム配分バーの幅0px問題など別件には触らない）。
- 既存の別件（`checkOperationGates` 14件の失敗など、修正前から再現するもの）は触らず別件のままにする。
- Main統合・本番配備はこのフローではしない（レビュー合格後にぴぴが手配する）。

## Acceptance

完了の線（裁定 (c)、すべて必須）：

1. **最終照合の再実施**：同じシード条件（空台帳・履歴付き合成台帳、PC 1280×800 / 390×844）で最終照合を再実施し、家計簿・貯金表・ホーム（配分後貯金額を含む）のいずれにも「未計算」が **0件** であること（モック比較の観点判定つき）。
2. **Web全体試験と上流連携試験の整合化・全件合格**：Web全体試験（`node tools/test-web.mjs` 等）と上流連携試験（`node tools/test-web.mjs --upstream-chain` 等）は新仕様へ整合化したうえで全件合格すること（弱体化禁止）。※既存の別件 `checkOperationGates` 14件は触らない。
3. **既存合格の維持**：単体試験は `d7474da` 時点の **1,821/1,821** が土台。新規テスト追加分を含め全件合格すること。`npm run typecheck` / `npm run build` / `npm run build:sync` / `npm run build:web` / `npm run verify:launcher` 等も合格。
4. **Edge 実操作確認**：同じシード条件で Microsoft Edge 実操作確認（開いて全タブ巡回、下流連携と「未計算」が出ないこと）を実施し、実測記録を残すこと。
5. **レビュー枝への push と一次証拠**：候補をレビュー枝（`review/TASK-213`）へ push し、固定SHA・実行コマンド・終了コード・件数を一次証拠として完了報告に含めること。

## 適用経路・版・配役

- **適用経路**：共通規定（`Osato-Gasu/ai-dev-workflow`）直接適用（指揮実装方式）
- **共通規定の読取版**：`Osato-Gasu/ai-dev-workflow` `main` `971b7aa2bfbd0c268278f0a2c7d99c476e57b066`（`AGENTS.md`・`RULES.md`）
- **基準SHA**：`d7474dafe616e49835dfc89c12124097171462f6`（`origin/main` 指定土台）
- **取りまとめ役**：Antigravity（Gemini Neon）
- **実装担当**：別セッション `codex / gpt-6.2-sol / reasoningEffort high`（`runtimeMode=full-access`、`isolation=worktree`）
- **独立レビュー**：新規別セッション `codex / gpt-6.3-astra / reasoningEffort medium`（`runtimeMode=full-access`、読み取り専用レビュー）。必須理由：初回連携・同期中核（`risk_paths`: `src/domain/**` 等）に触れる高リスク変更のため。
- **修正往復上限**：最大1回。1回の修正後も確定実害が残ったらループを止めてぴぴへ報告する。
- **操作許可**：ローカル実装・検証・レビュー枝（`review/TASK-213`）への push まで許可。Main統合・本番配備は不可。

## 履歴

- 2026-12-28: 取りまとめ役が TASK-213 を起票（土台 `d7474da`、ブランチ `work/TASK-213`）。共通規定 `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md` および TASK-212 最終照合レポート（`D:/Development/work/TASK-212-final-reconciliation/REPORT.md`）を照合。正本モック（103,497 bytes、MD5 `172847172030947269e770618f92befd`）を `D:/Development/work/task-213/asset-manager-prototype_20261227.html` に取得・検証済み。ホーム「配分後貯金額」の範囲追加を受理し、要件に反映。
- 2026-12-28: 実装担当が着手時と正式試験前に共通規定のリモート main を照合。最新の読取版と適用版はともに `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md`。同期 Web の初期手取りと生活費を読み取り専用で下流計算に使い、履歴付きの初期自動表示で当月の貯金表行を含める。本人の実入力、保存済み条件、未解決の連携と重複計上防止は保持する。実装担当の操作はローカルの候補固定・検証まで。
