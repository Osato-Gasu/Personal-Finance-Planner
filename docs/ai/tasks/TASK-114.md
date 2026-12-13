---
schema: 1
id: TASK-114
title: "車通勤の往復距離などで0.1単位の増減結果を正しく表示する"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-114
touches_paths: ["src/app/numeric-input.ts", "src/app/numeric-step-view.ts", "tests/numeric-input.test.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-114.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ確認と本人試用を後確認"
shared:
---

# TASK-114｜車通勤の0.1単位の増減表示

- 独立実装レビュー必須。共通入力と単一HTMLのため、別担当 GPT-6.3 Astra／Medium が試験済みSHAの全差分・証拠を読み取り専用で確認。必須0件、最大3回。
- 基準Main 3831bb3046b3d160a6e8e457d29222b9d3ddcbdd。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。READYの108～113は依頼対象外。既存上限・保護対象と重複なし。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 着手解釈：隔離Edgeで往復距離600000000000000.2を0.1増やしても末尾が.2のまま（red.log、終了1）。CALCULATIONS・DATA_MODELの0.1単位整数から表示を正確に復元し、増減と刻み表示を一致させる。通常値・境界・逆操作、他単位と既存保存を確認。計算、保存形式、同期、貯金には触れない。
- 担当セッション方式。初回実装・自己検証は当担当 GPT-6.3 Astra／Medium、初回1/7、自力修正1回、以降DEV-03。対象・全体・個別・merge_check・Windows file://・候補CI・統合後確認。実装、独立レビュー起動、作業枝と記録枝のpush・PR、合格時の両Main統合許可あり。
- ノートPCでMain管理。登録Developmentのrepos・専用work/TASK-114のcheckout・tmp・cache・evidence、実体と空きを照合。隔離プロファイルと合成データ限定。通常バッジ・本人試用はuser_trialで後確認。証拠保全後に専用作業木・一時物を撤収。

## 統合と確認結果

- 初回 4333f74a89601be01b885d38579fb24a8c02717d（当担当 GPT-6.3 Astra／Medium、1/7）。修正前の隔離Edge再現は終了1。修正後は末尾.2から.3への増加と.2への復帰が終了0。対象70件、全体950件、独立レビュー第1回の必須・任意各0件。[初回CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49087719542) も成功。準備時のPATHと試験コマンド名を修正して再実行した。
- その間にTASK-108がMainに統合されたため、基準を81fd3b7338d796b5f1a69b26412fee34b51c8e99へ更新。競合は単一HTMLだけで、両方のソースから再生成。保存層とTASK-108の差分なし。最終候補 bfc6e65e10e00984a00ab165510612455bf9be74（同担当、2/7として記録）合格。製品の追加修正・支援なし。正式試験・レビュー・統合前の共通読取版は適用版と同一。
- 最終候補の対象2ファイル70件、全体44ファイル957件、制度77件、NISA68件、iDeCo86件、総合28件、型・lint・書式・差分・ガバナンス・ビルド・launcher鮮度・Windows Edge file:// はすべて終了0。6画面で外部通信・コンソールエラー・画面エラー各0件。単一HTMLとdistのSHA-256は c1facb14a0639b332366433d7cd8a04c210a0bc2ef2c5d64acdfa5775506e744 で一致。
- [最終候補指定CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49089473431) は終了0、成功29、対象外1。両レビューとも delegate_task 経由の読み取り専用 GPT-6.3 Astra／Medium。第2回は最終SHAの全6ファイル・証拠・CIを照合し必須0件、任意0件、緩和なしで合格（updated/results.txt、hashes.txt、ci.json、review.txt）。
- [製品PR #168](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/168) を 897b63f80413f3cdf22f8d4cd43bee6b8418992c でMain統合。候補と統合版のtreeは b3619b39dbe632074c861a4238ea5ee92856a282 で一致。統合後も対象70件、全体957件、launcher鮮度、隔離Edgeでの正逆操作が終了0。
- DONE記録は本票のみ。製品差分なしのため製品試験・レビュー・CIを再利用。通常バッジ確認と本人試用は user_trial。実データの使用なし。
