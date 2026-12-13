---
schema: 1
id: TASK-115
title: "返済計画の固定年利を増減した際に小数第2位を保つ"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-115
touches_paths: ["src/app/numeric-input.ts", "tests/numeric-input.test.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-115.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "増減表示の修正、試験と独立レビュー"
shared:
---

# TASK-115｜返済計画の固定年利

- 独立レビュー必須。共通入力・単一HTMLのため試験済みSHAの全差分、保存不変と試験証拠を別の読み取り専用 GPT-6.3 Astra／Medium が確認する。
- 基準Main 492a0d050c4f21d210947f2e53a39a67da574163。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合済み。READYは対象外の109～113のみ、091は停止。051・055の既存仕様に沿う。共通直接適用・読取 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 着手解釈：隔離Edgeの返済計画で固定年利80000000000000.03を0.1増やすと末尾が.13でなく.12になる（red.log、終了1）。100分の1単位の整数を正確に表示し、逆操作で元に戻ること、通常値・境界と他単位を確認する。計算・保存・Web入口は変更しない。
- 担当セッション方式、当担当 GPT-6.3 Astra／Medium が実装・自己検証。初回1/7、自力修正1回、以降DEV-03。対象・全体・個別・merge_check・Windows file://・統合後確認。実装・独立レビュー起動・作業枝と記録枝のpush・PR・合格時の両Main統合許可あり。
- ノートPCでMain管理。登録Developmentのrepos、専用work/TASK-115のcheckout・tmp（キャッシュ含む）・evidenceの実体と空きを確認。合成データのみ。通常バッジ・本人試用はuser_trial。統合確認・証拠保全後に当担当が専用作業木・一時物を撤収。
