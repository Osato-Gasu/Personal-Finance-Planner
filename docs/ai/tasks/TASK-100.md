---
schema: 1
id: TASK-100
title: "NISA・iDeCoの整数欄で端数が丸められて保存されるのを防ぐ"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-100
touches_paths: ["src/modules/investments/investment-numeric.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-100.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "候補の試験と独立レビュー、CI、統合後確認"
shared:
---

# TASK-100｜投資の整数入力を保存前に検証する

- 独立実装レビュー要。投資残高等の誤保存を防ぐ修正のため、別担当 GPT-6.3 Astra／Medium に試験済み候補の全差分と証拠を読み取り専用で委任し、必須0件を確認する。
- Main 7f36fc2049def509771224520c5066631d8fcaf2 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合し、READYなし。共通直接適用、新規。適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 着手解釈：隔離Edge上の合成NISA計画で現残高234円から100.000000000000001が100円、1e-400が0円として再読込後にも残る。DATA_MODELの安全整数条件と既存の家計簿の検証方法に従い、NISA・iDeCo共通の整数欄で丸めて保存せず訂正を促す。空欄と0の区別、整数の指数表記、負の利回り、増減操作、計算・保存形式を維持。既存の保存不変・訂正試験を両画面に適用し、対象・全体・個別試験、必須検査、Windows file://、CI、統合後の再確認を行う。
- 進行役の一貫対応依頼に基づく担当セッション方式。当担当 GPT-6.3 Astra／Medium が実装、試験、レビュー手配、製品・記録枝のpushとPR、合格後の両Main統合を担当。初回1/7、自力修正未使用。
- Main管理はノートPC。登録Development内のrepos・Git管理先と専用workのcheckout・tmp・cache・evidenceは実体と空きを確認。両端末の通常バッジと本人試用はuser_trialで後確認。自宅PC・実データ不使用。
