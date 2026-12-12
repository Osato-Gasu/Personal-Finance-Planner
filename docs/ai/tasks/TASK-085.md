---
schema: 1
id: TASK-085
title: "返済計画の通常返済上書きを行の順で変えない"
kind: fix
status: DRAFT
mode: strict
risk: normal
owner:
branch: work/TASK-085
touches_paths: ["src/modules/overview/repayment-view.ts","tests/repayment-browser.ts","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-085.md"]
verification: NOT_RUN
runtime: PENDING
ci: NOT_REQUESTED
next_action: "運航で着手 GO を確認"
shared:
---

# TASK-085｜返済計画の通常返済上書きを行の順で変えない

- 優先 1（独立。先行TASKの完了は不要）。対象 Personal-Finance-Planner main `c259d2b027d6474641abf37c6dcb4c6aac580121`。
- 共通規定の読取版：ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の AGENTS.md・RULES.md。開始済みTASKと既存条件は変更しない。
- 合成データのみ。製品変更の着手、統合、配備はこの起票の対象外。着手GOと発注は運航側。確認は変更箇所を対象とし、15分目安・1回50分上限。Windows実機の対象確認は所定の隔離 VM と Edge の file://、端末の手配は運航で照合する。
- 既存 TASK-072・083・084 の後確認は対象外。

## 現象と根拠
`src/modules/overview/repayment-view.ts:343,440–453`。同じ借入先・同じ年月の通常返済上書きに、空欄1行と12,000円1行を置くと、空欄が先なら計算でき、12,000円が先なら重複エラーになる。チェックは既に格納済みの値に対して行うが、空欄は格納しないため。0円でも前後で結果が変わる。main の当該ループを取り出し合成入力で差を確認（ブラウザー実行ではない）。TASK-051 の「空＝既定、明示0＝0／変更する項目だけ上書き」に合わせる。TASK-055の入力ステップと、TASK-079の完済後追加返済は別件。

## 受入と確認
- 同一借入先・年月では、空欄は通常返済額の指定として数えない。空欄しかなければ既定、明示額が1件なら順序によらずその額、明示額が2件なら順序と値によらず既存の重複エラー。明示0円は1件の指定として扱う。
- 対象は「通常返済の月額上書き」の画面側の読取り。利息・充当の式、月別収支の上書き、初期残高、保存仕様、既存の借入先の参照検証は変更しない。別借入先・別年月の有効な設定を拒否しない。
- 合成の対象ブラウザー回帰で空欄＋正額と空欄＋0を両順序で入力し、当月の通常返済結果が一致し、翌月に既定額へ戻ることを確認する。空欄のみ、正額＋0の重複、別借入先／年月を対照。試算で台帳を書き換えない。
- 独立実装レビュー要。空欄／0／重複の解釈と、画面から試算に渡す額に範囲を絞る。
