---
schema: 1
id: TASK-083
title: "訂正確定後に月末実績の新しい有効版を表示する"
kind: fix
status: DRAFT
mode: strict
risk: normal
owner:
branch: work/TASK-083
touches_paths: ["src/modules/month-end/month-end-view.ts","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-083.md"]
verification: NOT_RUN
runtime: PENDING
ci: NOT_REQUESTED
next_action: "運航で着手 GO を確認"
shared:
---

# TASK-083｜訂正確定後に月末実績の新しい有効版を表示する

対象は Personal-Finance-Planner main `285f1f16d0a786be540bd7422aede38124a27a19`、共通規定の読取は ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a`（AGENTS.md／RULES.md）。合成データのみ。実装・統合・配備は本依頼の対象外。着手 GO と発注は運航側。変更箇所確認は15分目安、1回50分上限。

Gemini 指摘2。履歴の selectedRevision が再描画で優先される（:136–150）一方、確定保存には成功後の切替がない（:318–358）。TASK-082 は履歴閲覧中の下書き保持と訂正の親版を確認したもので、成功後の表示は対象外。

旧版を開いたまま訂正を確定し、永続化に成功したときだけ、その月の履歴選択と明細に新しい有効版を表示する。確定失敗や下書き保存では履歴閲覧の選択を維持し、処理中に別月を開いたときはその画面を奪わない。編集中の値の保持、親版、保存・排他の契約は変更しない。

Windows の所定隔離 VM、Edge の file:// と合成データで Rev2 有効・Rev1 閲覧からの訂正成功、失敗、下書き保存を対象回帰で確認。成功時は Rev3 の表示と親 Rev2、閲覧操作による追加書込みなしを照合。独立実装レビュー要（確定後表示と永続化の境界）。
