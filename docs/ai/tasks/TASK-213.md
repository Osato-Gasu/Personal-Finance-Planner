---
schema: 1
id: TASK-213
title: 手取り月額の下流連携修正（初期状態で家計簿・貯金表・ホームが『未計算』になる製品バグ）
kind: fix
status: DONE
mode: standard
risk: high
owner:
branch: review/TASK-213
touches_paths: ["src/modules/take-home/take-home-sync-layout.ts","src/modules/initial-projection.ts","src/domain/linked-value.ts","src/domain/budget.ts","src/modules/budget/budget-view.ts","src/app/web/plan-display.ts","src/app/web/savings-view.ts","src/app/web/home-view.ts","tests/task-203.test.ts","tools/test-budget-layout-web.mjs","tools/test-upstream-web.mjs","tools/test-web.mjs","Personal-Finance-Planner.html"]
verification: PASS
runtime: PASS
ci: 免除（CI は workflow_dispatch のみ。ローカルで typecheck・lint・format:check・build・verify:launcher・単体1,824/1,824・上流連携・Edge実操作を実測済み）
next_action: なし（Main統合・統合後スモーク・重量物クリーンアップ・本番配備 完了）。本番配備 Version `e8440b3d-d954-49cb-b354-670e4cfb2370`（配備前 `b3e8d87a`）。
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

- 2026-12-28: 実装セッション（Sol/High, `full-access`）が候補 `a435cded12aa9490c8bb637cd15d09a055b7a6f1` を作成。手取り月額の初期概算（237,866円）の下流連携、ホーム「配分後貯金額」の `budget.provisional` ゲート解消（同じ根）、履歴付き台帳の貯金表初期表示期間補正を実装。Edge実操作・最終照合で空台帳・履歴付き×PC/390pxの全32画面条件「未計算」0件（書込み0件）、単体1,824/1,824、上流連携・家計簿/手取りレイアウト全件合格。`checkOperationGates` 15件等は変更前と完全一致の既存別件（新規失敗0件）。
- 2026-12-28: 取りまとめ役が `origin/review/TASK-213` へ push し、独立レビュー（Astra/Medium, `full-access`, 読み取り専用）を実施。製品実装は確定実害0件で合格。取りまとめ役が実害基準で合格裁定。
- 2026-12-28: PR #320（`review/TASK-213` → `main`）を作成・マージ（統合SHA `6410bf47dfb2899cb26f0041425b05abb7acc772`、統合1回のみ）。統合済み `main` で統合後スモーク（`typecheck`、`build`、`verify:launcher`、`build:sync`、`build:web`、`build-web.mjs --synthetic`、`test-web.mjs --upstream-chain`、`npm test` 83ファイル 1,824/1,824）をすべて終了コード0で確認。
- 2026-12-28: 作業物フォルダ（`D:/Development/work/task-213/`）の重量物（`baseline`・`npm-cache`・`source`・`portable`・`tmp`・`workflow-source`・`base.tar`）を削除し、証跡（`REPORT.md`・`commands.json`・`evidence/`・`logs/` 等）を保持。
- 2026-12-28: 本番配備（Cloudflare）および配備前D1バックアップは、開発PCで `npx wrangler whoami` を実測し `You are not authenticated`（未認証）のため未実施として分離。ノートPC経路等でぴぴ側が別途実施要。
- 2026-12-28: 実装担当が着手時と正式試験前に共通規定のリモート main を照合。最新の読取版と適用版はともに `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md`。同期 Web の初期手取りと生活費を読み取り専用で下流計算に使い、履歴付きの初期自動表示で当月の貯金表行を含める。本人の実入力、保存済み条件、未解決の連携と重複計上防止は保持する。実装担当の操作はローカルの候補固定・検証まで。
- 2026-12-28: 本番配備（ぴぴの指示・TASK-212と同じ手順）。対象 Main `b49009ee`（`origin/main` 先頭、統合SHA `6410bf47`）。開発PCで `npx wrangler whoami` を再実測し認証済み（senritu1007 アカウント）。配備前 D1 バックアップ：`wrangler d1 export pfp-owner-20261215 --remote` 終了コード0、64,326バイト、保存先は利用者の Documents 配下 `pfp-backups/TASK-213-predeploy-b49009e-20261228/backup.sql`。ビルド `npm ci`・`npm run build:sync` 終了コード0。配備前の現行 100% は `b3e8d87a`（`wrangler deployments list` で確認）。配備 `wrangler deploy --config wrangler-production.toml` 終了コード0、新 Version ID `e8440b3d-d954-49cb-b354-670e4cfb2370`（100%、`b3e8d87a` と異なる）。主要ルート（`/`・`/index.html`・`/manifest.webmanifest`・`/sw.js`・`/api/state`）は直接 302、追従で 200。200 は Cloudflare Access のサインイン画面であり、アプリ本体の画面応答と配備後スモークはこの環境から未確認（Access 保護のため）。
