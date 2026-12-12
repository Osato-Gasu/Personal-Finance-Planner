---
schema: 1
id: TASK-086
title: "月末実績の保存エラーを別の月に表示しない"
kind: fix
status: DRAFT
mode: strict
risk: normal
owner:
branch: work/TASK-086
touches_paths: ["src/modules/month-end/month-end-view.ts","tests/month-end-browser.ts","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-086.md"]
verification: NOT_RUN
runtime: PENDING
ci: NOT_REQUESTED
next_action: "運航で着手 GO を確認"
shared:
---

# TASK-086｜月末実績の保存エラーを別の月に表示しない

- 優先 2（独立。先行TASKの完了は不要）。対象 Personal-Finance-Planner main `c259d2b027d6474641abf37c6dcb4c6aac580121`。
- 共通規定の読取版：ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の AGENTS.md・RULES.md。開始済みTASKと既存条件は変更しない。
- 合成データのみ。製品変更の着手、統合、配備はこの起票の対象外。着手GOと発注は運航側。確認は変更箇所を対象とし、15分目安・1回50分上限。Windows実機の対象確認は所定の隔離 VM と Edge の file://、端末の手配は運航で照合する。
- 既存 TASK-072・083・084 の後確認は対象外。

## 現象と根拠
`src/modules/month-end/month-end-view.ts:64–74,322–364`。月Aの保存が排他待ちの間に月Bを開くと、月Aの操作は対象月の照合で正しく拒否されるが、失敗通知は切断済みの通知ノードから文書全体の共通IDへフォールバックし、月Bの編集欄へ月Aのエラーが表示される。当該 catch の合成対照で月Bの通知ノードに書かれることを確認（ブラウザー実行ではない）。誤保存は確認していない。対象は押下時に接続済みかつ当該月が表示されていた操作の、切替後に届く失敗通知に限る。切替後に旧エディターのボタンを操作する既存の拒否・通知（tests/month-end-browser.ts:286–314、tools/test-portable-build.mjs:2516–2529）とは区別する。TASK-082 は同月の履歴閲覧中の入力保持、TASK-083 は訂正が成功したときの新有効版選択であり、今回の別月への失敗通知とは別。

## 受入と確認
- 月Aから開始した保存／確定が未完了または不成立のまま月Bを開いたとき、月Aの失敗は月Bの保存結果として表示されず、月Bの編集値・履歴・操作可否は変わらない。切替後にも月Aの未保存と理由を、月Aの操作と分かる通知で伝える。旧エディターの操作に対する既存の拒否と通知は残す。同じ月で通常の保存エラーが起きた場合は、理由を利用者が引き続き確認できる。
- 保存先の月、既存の世代・排他・有効版の拒否、下書き／確定の契約、確定後の履歴表示は変更しない。保存ロジックの作り直しは対象外。
- 合成の対象ブラウザー回帰でロック待ちの月A保存→月Bへ切替→待ち解除を制御し、保存拒否・台帳不変・月B自身の保存エラーが付かないことを確認。既存の切替後に旧ボタンを押す対照も維持する。保存開始後の実保存エラーと切替の組合せも、既存の試験用トランザクション中断等で対照し、月Aの失敗理由が分かることを確認する。月を変えずに失敗する対照でエラーが見え、入力を訂正して再操作できることも確認。
- 独立実装レビュー要。非同期の通知先と保存拒否・入力保持の境界に範囲を絞る。
