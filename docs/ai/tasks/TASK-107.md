---
schema: 1
id: TASK-107
title: "返済計画の元本などの整数欄で端数が丸められて試算されるのを防ぐ"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-107
touches_paths: ["src/modules/overview/repayment-view.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-107.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "候補の試験と独立レビュー"
shared:
---

# TASK-107｜返済計画の整数入力

- 独立実装レビューは必須。金額入力と単一HTMLに関わるため、実装・進行とは別の GPT-6.3 Astra／Medium が delegate_task で試験済みSHAの全差分と証拠を読み取り専用で確認し、必須0件を条件とする。
- 基準Main ebbc381c3c03bd58e3db1649c99bb918983944e7。入口・PROJECT・BACKLOG・製品規定・TASK・枝・稼働・PRを照合。READYと重複なし。091の候補上限は維持。共通直接適用、適用・読取版は ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 着手解釈：合成元本 1200.00000000000001 と 1e-400 がそれぞれ1200円と0円に化けるため、返済計画の整数欄は入力文字列から正確な整数にできる場合だけ試算する。端数では結果を出さず、正しい整数・整数相当の指数表記・0・任意欄の空欄継承・年利の小数・計算式・保存領域を維持する。
- 担当セッション方式。初回実装・試験は当担当 GPT-6.3 Astra／Medium。初回1/7、対象内の製品不具合なら自力修正1回、以降DEV-03。対象・全体・個別・merge_check・ビルド・Windows file:// の自己検証に加え、生成物を含むため候補指定CIと統合後確認を行う。
- ノートPCでMain管理。登録Development配下のrepos・専用work/TASK-107のcheckout・tmp・cache・evidenceと空きを確認。合成データと隔離プロファイルのみ。実装・レビュー起動・両枝pushとPR・機械門合格時の両Main統合許可あり。通常バッジと本人試用は後確認（user_trial）、自宅PC確認なし。証拠保全後に専用作業木・一時物を撤収する。
