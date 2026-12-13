---
schema: 1
id: TASK-115
title: "返済計画の固定年利を増減した際に小数第2位を保つ"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-115
touches_paths: ["src/app/numeric-input.ts", "tests/numeric-input.test.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-115.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジと本人試用を後確認"
shared:
---

# TASK-115｜返済計画の固定年利

- 独立レビュー必須。共通入力・単一HTMLのため試験済みSHAの全差分、保存不変と試験証拠を別の読み取り専用 GPT-6.3 Astra／Medium が確認する。
- 基準Main 492a0d050c4f21d210947f2e53a39a67da574163。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合済み。READYは対象外の109～113のみ、091は停止。051・055の既存仕様に沿う。共通直接適用・読取 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 着手解釈：隔離Edgeの返済計画で固定年利80000000000000.03を0.1増やすと末尾が.13でなく.12になる（red.log、終了1）。100分の1単位の整数を正確に表示し、逆操作で元に戻ること、通常値・境界と他単位を確認する。計算・保存・Web入口は変更しない。
- 担当セッション方式、当担当 GPT-6.3 Astra／Medium が実装・自己検証。初回1/7、自力修正1回、以降DEV-03。対象・全体・個別・merge_check・Windows file://・統合後確認。実装・独立レビュー起動・作業枝と記録枝のpush・PR・合格時の両Main統合許可あり。
- ノートPCでMain管理。登録Developmentのrepos、専用work/TASK-115のcheckout・tmp（キャッシュ含む）・evidenceの実体と空きを確認。合成データのみ。通常バッジ・本人試用はuser_trial。統合確認・証拠保全後に当担当が専用作業木・一時物を撤収。

## 統合と確認結果

- 初回実装 3dae01748b09a175d25a7fe4dd8c16df81d73f76。準備時にnpmの子プロセス用PATHを修正。TASK票の状態名だけを規定に合わせ、最終候補 e342007ac20d74c6a9f64647f66738e24d02f8a8（当担当 GPT-6.3 Astra／Medium、製品1/7、追加修正なし）で再確認。正式試験・レビュー・統合前の共通読取版は適用版と同じ。
- 隔離Edgeで同一の合成入力を検証。修正前は末尾.03から.12で終了1、修正後は.03 → .13 → .03で終了0（red.log、final-green.log）。試算前後の台帳不変。対象3ファイル90件、全体44ファイル964件、制度77件、NISA68件、iDeCo86件、総合28件合格。型・lint・書式・差分・ビルド・launcher鮮度・ガバナンス・Windows file:// が終了0。6画面で外部通信、コンソール・画面エラー各0件。単一HTMLとdistのSHA-256は 7f87d1f9e71939c318a2f56b1c39d9a00e947b659cf9863e15854b13c58b1b8a で一致。
- 読み取り専用の別担当 Codex exec GPT-6.3 Astra／Medium、ephemeral。最終候補の全5ファイルと試験証拠を照合し必須0件、任意0件、緩和なしで合格（final.txt、timing.txt、test-portable.log、hashes.txt、review.txt）。[候補指定CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49093670775) 成功29、対象外1（ci.json）。
- [製品PR #170](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/170) を 683c2c6e8f74f59b7f666b427110e11b441bcda9 でMain統合。候補と統合版のtreeは f28fd01e1d2ebd0f3dea7019ec3a77ec2ab36460 で一致。統合後も対象90件・全体964件・launcher鮮度・隔離Edgeの正逆操作が終了0。
- DONE記録は本票のみ。製品差分がないため製品試験・独立レビュー・CIは上記結果を再利用。通常バッジ・本人試用は user_trial。実データの使用なし。
