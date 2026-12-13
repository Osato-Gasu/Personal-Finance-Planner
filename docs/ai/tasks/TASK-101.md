---
schema: 1
id: TASK-101
title: "手取り計算の整数欄で端数が丸められて保存されるのを防ぐ"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-101
touches_paths: ["src/modules/take-home/take-home-view.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-101.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "候補の試験と独立レビュー、CI、統合後確認"
shared:
---

# TASK-101｜手取り計算の金額を保存前に検証する

- 独立実装レビュー要。保険料などの誤保存を防ぐため、別担当 GPT-6.3 Astra／Medium が試験済み候補の全差分と証拠を読み取り専用で確認。必須指摘0件が条件。
- 基準Main 258852785d28f4ae6df48d787309a322216704d5 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。READYなし。投資画面とは別の手取り画面固有の保存処理。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 着手解釈：Windows隔離Edgeの合成プランで手入力の年間健康保険料（初期null）に100.000000000000001、1e-400を順に入力すると保存値は100円、0円となり、保存不変試験が終了1（red.log）。DATA_MODELの安全整数条件に従い、手取りの共通整数入力で変換前に検証し、誤保存を防ぎ訂正を促す。空欄の0／null、整数の指数表記、増減、計算・保存形式を維持。保存不変と訂正の回帰、対象・全体・個別試験、必須検査、Windows file://、CI、統合後確認を行う。
- 進行役の依頼による担当セッション方式。当担当 GPT-6.3 Astra／Medium が実装・試験、指定の独立レビュー起動、製品枝と記録枝のpush・PR作成・合格後の両Main統合を担当。初回1/7、自力修正未使用。
- Main管理はノートPC。登録Development内のrepos・Git管理先・専用workのcheckout・tmp・cache・evidenceと空きを確認。通常バッジと本人試用はuser_trial。自宅PC・実データ不使用。
