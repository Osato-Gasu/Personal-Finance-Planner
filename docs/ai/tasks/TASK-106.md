---
schema: 1
id: TASK-106
title: "給与計画の時間外倍率を小数4桁まで正確に保存・再表示する"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-106
touches_paths: ["src/modules/payroll/payroll-view.ts", "src/app/numeric-input.ts", "tests/numeric-input.test.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-106.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "候補の試験と独立レビュー"
shared:
---

# TASK-106｜給与計画の時間外倍率

- 基準Main 51ffc7c539a5152597741b0675a593b46a893139。AGENTS・PROJECT・BACKLOG・DELIVERY_PLANとTASK記録を照合。READYなし。091は上限停止、後継092はDONE。作業枝・稼働・PRの重複なし。共通直接適用。適用・読取版は ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- Windowsの隔離Edgeで合成給与計画に600000000000.0003を入力。保存整数が6000000000000003から1ずれることを対象試験で再現（target-red.log、終了1）。基本給0で計算上限の影響を除外した。
- CALCULATIONS.md・DATA_MODEL.mdの整数単位を守り、時間外倍率の文字列と保存整数を直接変換する。手入力、更新後の再表示と増減、通常倍率への復帰を確認。小数4桁の入力制限、保存形式、金額計算と他の項目の動作を保つ。
- 担当セッション方式。振り分け確認済み、当担当 GPT-6.3 Astra／Medium が実装・試験。初回1/7、対象内の製品不具合なら自力修正1回、以降DEV-03。給与の保存と共通入力・launcherに関わるため独立レビュー必須。別担当 GPT-6.3 Astra／Medium に試験済みSHAの全差分と証拠を読み取り専用で渡し必須0件を確認。対象・全体・個別・merge_check・ビルド・Windows file:// と統合後確認を実施。
- ノートPCでMain管理。実装、独立レビュー起動、両枝push・PR、合格後の両Main統合許可あり。登録Developmentのrepos・Git管理先・専用work/TASK-106のcheckout・tmp・cache・evidenceの実体と空きを確認。統合後に証拠を保全し専用作業木・一時物を撤収。自宅PC・実データ不使用。通常バッジ・本人試用は後確認TODO（user_trial）。
