---
schema: 1
id: TASK-114
title: "車通勤の往復距離などで0.1単位の増減結果を正しく表示する"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-114
touches_paths: ["src/app/numeric-input.ts", "src/app/numeric-step-view.ts", "tests/numeric-input.test.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-114.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "試験と独立レビュー後、候補CIと統合後確認"
shared:
---

# TASK-114｜車通勤の0.1単位の増減表示

- 独立実装レビュー必須。共通入力と単一HTMLのため、別担当 GPT-6.3 Astra／Medium が試験済みSHAの全差分・証拠を読み取り専用で確認。必須0件、最大3回。
- 基準Main 3831bb3046b3d160a6e8e457d29222b9d3ddcbdd。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。READYの108～113は依頼対象外。既存上限・保護対象と重複なし。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 着手解釈：隔離Edgeで往復距離600000000000000.2を0.1増やしても末尾が.2のまま（red.log、終了1）。CALCULATIONS・DATA_MODELの0.1単位整数から表示を正確に復元し、増減と刻み表示を一致させる。通常値・境界・逆操作、他単位と既存保存を確認。計算、保存形式、同期、貯金には触れない。
- 担当セッション方式。初回実装・自己検証は当担当 GPT-6.3 Astra／Medium、初回1/7、自力修正1回、以降DEV-03。対象・全体・個別・merge_check・Windows file://・候補CI・統合後確認。実装、独立レビュー起動、作業枝と記録枝のpush・PR、合格時の両Main統合許可あり。
- ノートPCでMain管理。登録Developmentのrepos・専用work/TASK-114のcheckout・tmp・cache・evidence、実体と空きを照合。隔離プロファイルと合成データ限定。通常バッジ・本人試用はuser_trialで後確認。証拠保全後に専用作業木・一時物を撤収。
