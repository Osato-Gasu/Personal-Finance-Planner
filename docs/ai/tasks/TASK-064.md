---
schema: 1
id: TASK-064
title: "負の法定控除後手取りを連携しない"
kind: fix
status: MERGED
mode: strict
risk: high
owner: "担当セッション（Gemini 4 Neon / Low）"
branch: work/TASK-064
touches_paths: ["src/domain/take-home-calculator.ts","src/domain/take-home-current-context.ts","src/domain/linked-value.ts","src/domain/overview.ts","src/modules/take-home/take-home-view.ts","tests/*","Personal-Finance-Planner.html","docs/ai/tasks/TASK-064.md"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: "統合済み。両機の統合後 Main 確認の残りを照合"
shared:
---

# TASK-064｜負の法定控除後手取りを連携しない

報告 #3。[分割と共通条件](../drafts/confirmed-fixes-20261208.md)。

**独立実装レビュー：要。** 給与連携、手取り・家計・Overviewの計算結果の公開境界。 正式な候補SHAと受入・回帰の証拠を照合する。別TASKの固定条件は変更しない。

## 範囲・合格条件

計算段で法定控除合計が額面を超えた場合を既存結果契約の `incomplete` とし、理由を画面に提示。手取り・月平均・控除率を連携に出さず、登録済み入力は保全し、旧complete値・0円・手入力へ自動置換しない。自動家計、明示リンク、Overviewの全入口で同じ扱い。計算手取りがちょうど0円は従来どおり有効（額面0・控除0に既存の未入力判定があればその契約を保持）、正値と正常税額・丸めは不変。手取り後の家計残額の赤字は別の有効な指標のまま。
計算不能を示す既存の `incomplete` を使い、数値が有効でも計算結果が負になる入力の保存を `out-of-range` によって新たに拒まない。入力保存と結果採用は別。実際に安全整数でない入力を拒否する既存経路は変更しない。 保存・再読込・再編集できることも確認する。

額面100・控除166相当の合成境界、同額と1円未満／超過、手入力・給与連携・住民税概算、正常→不正→正常の切替で連携と表示に古い値が残らないこと。TASK-062の給与計画・賞与・残業の整数分、刻み幅／配置・保存経路は変更しない。共通の給与→手取り代表回帰を運航が双方の差分と照合し、同じ試験ファイル・起動枠は同時に書かない。どちらの着手にも相互の完了を一律の条件にしない。

## 共通の実施条件

- 基準：Project Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`。入口・PROJECT・BACKLOG・関連コードを照合。共通Main読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（AGENTS.md／RULES.md）。新規TASKはProjectの直接適用経路。開始・再開・引継ぎと所定の区切りの最新版照合、既存固定経路の維持、正式採番／作業枝／許可の再照合は運航が担当。既存ルールの改訂なし。担当・方式の途中変更はDEV-03の正規引継ぎで可能。単一書き手、証拠と既存枠を保全する。
- 検証：各受入と関連回帰は合成のみ。固定した候補のProject既定 merge_check（型・lint・format・全体試験・launcher鮮度・差分確認）、正規ビルドと生成単一HTMLを照合。同版の原票・起動経路・試験実行有無を記録。コード変更を入れるTASKはノートPC Windows標準Edgeの隔離プロファイルで既定のポータブル確認と対象の代表操作。バッジの登録済み自宅PC／ノートPCと3段階・管理PCをProject／DEV-05の通常条件で照合する。実機でだけ実証すべき事項は自動試験で代用しない。本人操作の要否もProjectに従い、実データや通常プロファイルでの検証は不要。
- 保存スキーマ、制度ルールの出典・適用期間、既存端数規則、データの分離と保全、外部通信なしの単一HTMLを維持。補助試験・配布物はこのTASKの変更に必要な分だけ。前提と違う実装・仕様が見つかれば影響部分だけ設計へ戻し、独立なTASKは続行。設計レビューは実装レビューではない。本人の実装GO、push／PR・統合等の許可は別。運航の手番であり、本記録は発注しない。

## 実装・検証記録

- 適用経路：直接適用（担当セッション方式、DEV-03／DEV-04／DEV-05）
- 共通規定読取版：`Osato-Gasu/ai-dev-workflow` `main` `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（`AGENTS.md`・`RULES.md`）
- 基準 SHA：`5c984dd89c5ddee659efb32efeb61b6d27fb637f`（Project Main）
- 設計参照：`docs/ai/drafts/confirmed-fixes-20261208.md`（固定版 `b2e8dde5adff4e15a23cb388b1015f42fde8ab62`）
- 検証結果（候補1）：
  - `typecheck` (`tsc --noEmit`): PASS
  - `lint` (`eslint`): PASS
  - `format:check` (`prettier --check`): PASS
  - `test` (`vitest run`): PASS（36 files / 725 tests、新規 `tests/task-064-negative-take-home.test.ts` 6 tests 含む）
  - `verify:launcher` (`sync-root-launcher.mjs --check`): PASS（416127 bytes）
  - `git diff --check`: PASS
  - `test:portable` (`tools/test-portable-build.mjs`, Windows Edge 隔離プロファイル): PASS（`channel=msedge, runtimeRequests=0, consoleErrors=0, pageErrors=0`）
- 独立実装レビュー R1（Astra/Medium、候補1 `afdbb793e6a3465abff0ee2d078b5212bc692122`）：不合格（必須指摘1件：`budget-view.ts` の `broken-link` 時に月間手取り欄へ `manualYen` が表示される）。
- 自力修正（1/1、DEV-03）：`src/modules/budget/budget-view.ts` の本人・相手月間手取り欄を `broken-link` 時は空欄＋`placeholder="未算出"`・`required=false` とし、保存済み `manualYen` を保持したまま未算出と分かる表示に修正。`tests/task-064-negative-take-home.test.ts` に自動連携・明示リンク双方の画面表示回帰（正常→控除超過→正常）を追加。
- 検証結果（候補2）：`typecheck` / `lint` / `format:check` / `test`（36 files / 727 tests）/ `verify:launcher`（416409 bytes）/ `git diff --check` すべて PASS。

## 記録の照合（2026-12-10）

統合後に状態欄を実態へ合わせた追記。過去の記述はその時点の記録として残す。今回は試験・実機確認を実行していない。

- 統合：[PR #74](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/74)。候補（PR head）`5d4f84a7b0cdd52154d7018cc8ff1abe991246ef`、統合コミット `2662dcd06f90ab15ffe37c9097c871b06067a4b8`。head と統合コミットのツリー：差分あり（取り込み先の別変更によるもので、自動マージの結果と一致）。
- 独立実装レビュー：R2（Astra／Medium）合格・必須0件（PR #74 本文）。
- 実機：統合前の未push段階はノートPCと自宅PCで合格（PR #74 本文）。統合後はノートPCで test:portable 合格（担当セッションの返却報告）。
- 未確認：push済み段階の両機確認、ノートPC以外の統合後 Main 確認、ノートPCの Main バッジ起動。
