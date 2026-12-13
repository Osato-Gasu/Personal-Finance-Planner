---
schema: 1
id: TASK-104
title: "バックアップ通知間隔の小数が整数に丸められて保存されるのを防ぐ"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-104
touches_paths: ["src/modules/settings/settings-view.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-104.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "候補の試験と独立レビュー、CI、統合後確認"
shared:
---

# TASK-104｜設定画面のバックアップ通知間隔を正確に保存する

- 独立実装レビュー要。設定値の誤保存を防ぐため、試験済み候補の全差分と同じSHAの証拠を別担当 GPT-6.3 Astra／Medium が読み取り専用で照合し、必須指摘0件を条件とする。
- 基準Main 8e21f50d13096ad82ae133f5d5afddaa09e15858 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。READYなし、104未使用。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 再現。隔離Edgeで合成プランの通知間隔30日に 100.000000000000001 を入力し保存すると、再読込後100日となる。保存不変の試験が終了1（red.log）。TASK-099〜101とは別の設定画面の送信処理。
- 着手解釈。既存の1〜365日の整数条件を送信前に元の文字列で検証。端数は日本語で訂正を促して保存せず、整数を表す指数表記は通常通り保存。通知判定・保存形式・数値増減・保存中のロックを維持。対象・全体・個別試験、必須検査、Windows file://、CI、統合後確認を行う。
- 進行役の在庫補充依頼に基づく定型修正。担当セッション方式、当担当 GPT-6.3 Astra／Medium が実装・試験、指定の独立レビュー起動、両枝のpush・PR作成・合格後の両Main統合を担当。初回1/7、自力修正未使用。ノートPCでMain管理。登録Developmentのrepos・Git管理先・専用work/TASK-104のcheckout・tmp・cache・evidenceと空きを確認。証拠保全後に専用作業木と一時物を撤収。通常バッジと本人試用はuser_trial。自宅PC・実データ不使用。
