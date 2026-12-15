---
schema: 1
id: TASK-134
title: "貯金表の開始月の最低残高日を開始日以降にする"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-134
touches_paths: ["tools/test-savings-web.mjs","tools/test-web.mjs","tests/fixtures/migration.ts","Personal-Finance-Planner.html","src/domain/savings.ts","tests/savings.test.ts","docs/ai/tasks/TASK-134.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "通常入口での本人試用は後確認"
shared:
---

# TASK-134｜貯金表の開始月の最低残高日を開始日以降にする

- 起票元：2026-12-14／15 Geminiバグチェック。報告版 f40d3d28、bbfea2a0。照合Main `bbfea2a0296cddb6f2c4374e1eb05665303b9513`。共通参照版 ai-dev-workflow `ab69cf3a010f2a056ea51a433b7cd4bd47618471` の AGENTS.md／RULES.md。担当セッション方式を既定とし、着手時に正規担当・実行環境・許可・最新読取版を別途確認。
- 根拠：12/14 #1。[savings.ts:351–390](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/bbfea2a0296cddb6f2c4374e1eb05665303b9513/src/domain/savings.ts#L351-L390) は開始日以前の収支を除くのに、開始残高を下回らない場合の最低残高日を開始月1日とする。関連TASK-111、126、129、進行中130は別範囲。
- 受入：開始月の開始残高の候補日は手動／自動の実開始日。下回る収支があれば該当日。後続月の月初候補、同額は先着、開始日以前の収支非計上、金額・イベント順・警告条件は維持する。
- 対象試験：月途中に開始して行なし／増加のみ／後日低下・同額を対照。自動開始、月末・翌月繰越と表示される日付を合成で確認。独立実装レビュー要（残高集計・警告の回帰と変更範囲）。
- 確認は変更と直接影響を中心に15分目安、1回50分上限。Projectの必須検査は維持、通常全件巡回は別扱い。合成データのみ。起票時点で独立設計レビュー・READY化・製品変更・実装試験・Main統合・配備は行わない。


## 2026-12-15 設計固定
- Main f43347504dc9e15f01997885c2703f7d3b5544ac、起票9646293e、共通直接適用・最新読取 bee4dff189a39e065ddb615f8a01bdd53e4e88b9 AGENTS.md / RULES.md。担当セッション方式、Windows、依頼により実装・試験・別担当起動・作業枝push・PR・Main統合・DONE記録まで一貫対応。Astra 6.3 Low（独立レビューも依頼指定で標準Mediumの例外）。初回・自力修正各1、総枠7。高リスク計算のため独立実装レビュー必須。
- Gemini指摘とDots 12/15の補足を採用。開始日終了時の残高を当日の候補とする。当日を含む過去の単発・反復は計上しない。5/15に10万円、取引なし・増加のみ・元に戻る場合は最低10万円・5/15。5/20に9万円、後日同額でも5/20。自動は確定5/31の10万円を画面で参照し、最低日5/31、翌月6/1、月初末10万円を確認。金額・順序・警告は維持。対象は計算、単体・同期画面試験と合成入力、生成HTML。独立設計レビュー必須0、READY。
- 修正前の合成単体・同期版Edge表示で5/1を再現。初回3fe07fb1e41af1a9449a0642848f4c37c35425ba は全1043件・型・launcher合格、試験コードのlint・整形不合格。2件目は文字列変換と整形、TASK状態の表記を修正。期待値・判定・製品は不変、残5。生成HTMLはビルド一致のため変更なし。
- 2件目 5beda19f07cbf067727d549c77047d01dfdf53a5。全1043件、型・lint・整形・差分・ガバナンス・同期版Web合格。launcher・単一HTMLは初回と製品・入力が同一で結果を再利用（Windows Edge file:// 合格）。同期版は確定5/31・翌6/1の最低日と両月10万円を実画面で照合。独立実装レビュー必須0（単一HTMLは担当確認）。試験・レビュー・統合前の共通読取版は同じ。手動CI未依頼。
- PR #213 で Main 5ed73792514c0cbd31255c11985f6f23217d8b53 に統合。候補と同一ツリー、統合後の貯金関連37件・Edge Web再試験合格。本人試用は後確認。配備・実データ操作なし。
