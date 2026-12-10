---
schema: 1
id: TASK-070
title: "旧形式の入力検証と読込処理を安定させる"
kind: fix
status: MERGED
mode: strict
risk: high
owner: Gemini 4 Neon (担当セッション方式)
branch: work/TASK-070
touches_paths: ["src/domain/state.ts","src/domain/migration.ts","src/data/storage-repository.ts","tests/migration-repository.test.ts","tests/storage-repository.test.ts","Personal-Finance-Planner.html","docs/ai/tasks/TASK-070.md"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: "統合済み。両機確認の残りを照合"
shared:
---

# TASK-070｜旧形式の入力検証と読込処理を安定させる

報告 #19・#21。[分割と共通条件](../drafts/confirmed-fixes-20261208.md)。

**独立実装レビュー：要。** 移行互換性・JSON検証・データ保全。 正式な候補SHAと受入・回帰の証拠を照合する。別TASKの固定条件は変更しない。

## 範囲・合格条件

#19：旧スキーマの既に独立して解析済みの値に掛かる不要なコピーだけ除く。旧v1–v9・現行v10の検査と正規化、未知項目・欠損の扱い、既存移行結果／再移行・入力非変更／参照独立性を維持し、レビューで除いた全体コピーを示す。実時間の数値目標は置かない。
#21：外部JSONの構造検証を安全に終了させ、既存の禁止キー・検証順・復元取消時の書込0を維持。移行フックの前後の両方を確認し、処理不能な入力を一貫した検証エラーにする。受理する全世代の実スキーマを誤拒否しない。無効時に既存保存・対象外データを変更しない。合成の境界検査だけを実施し、運航の生入力・配布済み実データは記録しない。#7/#18と共有する保存リポジトリの取り込みを直列化する。

## 共通の実施条件

- 基準：Project Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`。入口・PROJECT・BACKLOG・関連コードを照合。共通Main読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（AGENTS.md／RULES.md）。新規TASKはProjectの直接適用経路。開始・再開・引継ぎと所定の区切りの最新版照合、既存固定経路の維持、正式採番／作業枝／許可の再照合は運航が担当。既存ルールの改訂なし。担当・方式の途中変更はDEV-03の正規引継ぎで可能。単一書き手、証拠と既存枠を保全する。
- 検証：各受入と関連回帰は合成のみ。固定した候補のProject既定 merge_check（型・lint・format・全体試験・launcher鮮度・差分確認）、正規ビルドと生成単一HTMLを照合。同版の原票・起動経路・試験実行有無を記録。コード変更を入れるTASKはノートPC Windows標準Edgeの隔離プロファイルで既定のポータブル確認と対象の代表操作。バッジの登録済み自宅PC／ノートPCと3段階・管理PCをProject／DEV-05の通常条件で照合する。実機でだけ実証すべき事項は自動試験で代用しない。本人操作の要否もProjectに従い、実データや通常プロファイルでの検証は不要。
- 保存スキーマ、制度ルールの出典・適用期間、既存端数規則、データの分離と保全、外部通信なしの単一HTMLを維持。補助試験・配布物はこのTASKの変更に必要な分だけ。前提と違う実装・仕様が見つかれば影響部分だけ設計へ戻し、独立なTASKは続行。設計レビューは実装レビューではない。本人の実装GO、push／PR・統合等の許可は別。運航の手番であり、本記録は発注しない。

## 実装・検証記録（2026-12-08）

- 共通規定読取版：`Osato-Gasu/ai-dev-workflow` `main` `540798c9a37a3f90b84d4185ff47b8e04d1cde0e`（`AGENTS.md`・`RULES.md`）
- Project Main 基準 SHA：`fe00ab7e7a2266851ef3d4ba2718a971e42673e3`（TASK-066 統合済み）
- 方式・許可：担当セッション方式。ローカル実装・検証・独立レビュー手配まで。push・PR・main 統合は未実施。
- 除いた不要な全体コピー（#19）：
  - `src/domain/state.ts`：`parseSchemaVersion9AppState` / `parseSchemaVersion8AppState` / `parseSchemaVersion7AppState` / `parseSchemaVersion6AppState` / `parseSchemaVersion5AppState` で既に独立して解析済みの `parsed` に対する `structuredClone(parsed)`、`parseSchemaVersion9AppState` / `parseSchemaVersion8AppState` の `currentLike` 構築時の `structuredClone(plan)` / `structuredClone(EMPTY_COMMUTING_FUEL_ESTIMATE)`、`parseSchemaVersion4AppState` / `parseSchemaVersion3AppState` で読み取り専用 `validateAppState` 呼び出し時の `structuredClone(state)` を除去。
  - `src/domain/migration.ts`：`migrateToCurrentState` の内部連鎖を `migrateV2Owned`〜`migrateV9Owned` に分離し、既に独立して解析済みの状態に対する各世代の `structuredClone(previous)` / `structuredClone(plan)` / `structuredClone(plan.deductions)` / `structuredClone(previous.budget)` を除去。直接呼出可能な `export function migrateV6`〜`migrateV9` は入口で `structuredClone(previous)` を維持し入力非変更・参照独立性を保全。
- 外部JSON構造検証の安定化（#21）：
  - `src/data/storage-repository.ts`：`assertNoDangerousKeys` を明示スタックによる反復DFSへ置換し、`MAX_IMPORT_NESTING_DEPTH = 64` による深さ制限と `ancestors` / `verifiedSubtreeHeight`（部分木高さキャッシュ）による循環参照検出・共有非循環参照のプロパティ順非依存な深さ判定を追加。禁止キー（`__proto__`/`constructor`/`prototype`）・深さ優先の検証順（先行プロパティの子孫→後続兄弟）・移行フック前後（`parsed` および `prepared`）の両方での検査・復元取消時の書込0を維持。
- 候補履歴：
  - 候補1 `d8b79113fcd48196cfafda3e49dcb7f609a0d7b6`｜Gemini 4 Neon｜R1 独立レビュー（GPT-6.2 Astra/Medium）FAIL（#21 必須2件：共有参照の深さ判定のプロパティ順依存、複数禁止キーの報告順）｜次：自力修正1/1
- 検証（合成データのみ、最新候補）：
  - `npm run build` / `npm run verify:launcher`：PASS（`Personal-Finance-Planner.html` 417,946 bytes、`dist/index.html` と一致）
  - `npm run typecheck` / `npm run lint` / `npm run format:check` / `git diff --check`：PASS
  - `npm test`：PASS（37 files, 763 tests）
  - `npm run test:portable`（ノートPC Windows 標準 Edge 158.0.4370.45 隔離プロファイル）：PASS（`runtimeRequests=0`, `consoleErrors=0`, `pageErrors=0`）

## 記録の照合（2026-12-10）

統合後に状態欄を実態へ合わせた追記。過去の記述はその時点の記録として残す。今回は試験・実機確認を実行していない。

- 統合：[PR #79](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/79)。候補（PR head）`4eaefe395196edf159f476368390b9a79cce963f`、統合コミット `fddc8a6df577f3aa7baa26179d417558b54ab4e0`。head と統合コミットのツリー：同一。
- 独立実装レビュー：R2（GPT-6.2 Astra／Medium）合格・必須0件（PR #79 本文）。
- 実機：ノートPCの隔離 Edge で統合前・統合後の test:portable 合格（PR #79 本文と担当セッションの返却報告）。
- 未確認：ノートPC以外の各段階の確認、ノートPCの Main バッジ起動。
