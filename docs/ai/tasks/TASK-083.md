---
schema: 1
id: TASK-083
title: "訂正確定後に月末実績の新しい有効版を表示する"
kind: fix
status: ACTIVE
mode: strict
risk: normal
owner:
branch: work/TASK-083
touches_paths: ["src/modules/month-end/month-end-view.ts","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-083.md"]
verification: NOT_RUN
runtime: PENDING
ci: NOT_REQUESTED
next_action: "対象試験・隔離起動・独立実装レビュー"
shared:
---

# TASK-083｜訂正確定後に月末実績の新しい有効版を表示する

対象は Personal-Finance-Planner main `285f1f16d0a786be540bd7422aede38124a27a19`、共通規定の読取は ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a`（AGENTS.md／RULES.md）。合成データのみ。実装・統合・配備は本依頼の対象外。着手 GO と発注は運航側。変更箇所確認は15分目安、1回50分上限。

Gemini 指摘2。履歴の selectedRevision が再描画で優先される（:136–150）一方、確定保存には成功後の切替がない（:318–358）。TASK-082 は履歴閲覧中の下書き保持と訂正の親版を確認したもので、成功後の表示は対象外。

旧版を開いたまま訂正を確定し、永続化に成功したときだけ、その月の履歴選択と明細に新しい有効版を表示する。確定失敗や下書き保存では履歴閲覧の選択を維持し、処理中に別月を開いたときはその画面を奪わない。編集中の値の保持、親版、保存・排他の契約は変更しない。

Windows の所定隔離 VM、Edge の file:// と合成データで Rev2 有効・Rev1 閲覧からの訂正成功、失敗、下書き保存を対象回帰で確認。成功時は Rev3 の表示と親 Rev2、閲覧操作による追加書込みなしを照合。独立実装レビュー要（確定後表示と永続化の境界）。

## 実装の着手（2026-12-12）

- 基準 Main は `285f1f16d0a786be540bd7422aede38124a27a19`。起票 `3d91f724e73f83cab16b7fd4b4a38a8bdc5236aa` の本 TASK 記録を取り込み、起票の親と基準 Main が同一であることを照合した。Astra／Medium の独立設計レビューは必須指摘0件（着手依頼の記載）。共通規定の適用版と着手時の最新読取版はともに `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。
- 訂正版が台帳に確定したとき、その月の表示を確定した版へ合わせる。失敗と下書き保存では閲覧中の版を保ち、保存中に別の月を選んだ場合もその月の表示を保つ。合成データで選択・明細・親版・書込みを確認する。
- 担当セッション方式。ノートPCの登録作業ルート内の専用 checkout・tmp・evidence を使う。Codex GPT-6.2 Sol／High が実装・試験・統合を受け持ち、確定と保存の境界を試験済み候補に対する独立実装レビューで確認する。レビューは担当が CLI から GPT-6.2 Astra／Medium を読み取り専用かつ `--ephemeral` で起動する。
- 2026-12-12 の判断委任により実装・試験・レビューの起動を行い、機械門に合格した場合は担当が作業枝への push、PR 作成、Main 統合、統合後確認、DONE 記録の PR 統合を行う。Windows 隔離 VM とノートPCでは、開発版・リモート取得の最新版・統合後の Main 版を対象に、専用バッジと新規 Edge プロファイルで確認する。開発PCの Main 版バッジ確認は後確認 TODO。実データは使用しない。専用試験資源は証拠保全と統合後確認の後に撤収する。
