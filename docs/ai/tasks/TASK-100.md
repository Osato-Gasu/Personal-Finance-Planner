---
schema: 1
id: TASK-100
title: "NISA・iDeCoの整数欄で端数が丸められて保存されるのを防ぐ"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-100
touches_paths: ["src/modules/investments/investment-numeric.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-100.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジと本人試用を後確認"
shared:
---

# TASK-100｜投資の整数入力を保存前に検証する

- 独立実装レビュー要。投資残高等の誤保存を防ぐ修正のため、別担当 GPT-6.3 Astra／Medium に試験済み候補の全差分と証拠を読み取り専用で委任し、必須0件を確認する。
- Main 7f36fc2049def509771224520c5066631d8fcaf2 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合し、READYなし。共通直接適用、新規。適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 着手解釈：隔離Edge上の合成NISA計画で現残高234円から100.000000000000001が100円、1e-400が0円として再読込後にも残る。DATA_MODELの安全整数条件と既存の家計簿の検証方法に従い、NISA・iDeCo共通の整数欄で丸めて保存せず訂正を促す。空欄と0の区別、整数の指数表記、負の利回り、増減操作、計算・保存形式を維持。既存の保存不変・訂正試験を両画面に適用し、対象・全体・個別試験、必須検査、Windows file://、CI、統合後の再確認を行う。
- 進行役の一貫対応依頼に基づく担当セッション方式。当担当 GPT-6.3 Astra／Medium が実装、試験、レビュー手配、製品・記録枝のpushとPR、合格後の両Main統合を担当。初回1/7、自力修正未使用。
- Main管理はノートPC。登録Development内のrepos・Git管理先と専用workのcheckout・tmp・cache・evidenceは実体と空きを確認。両端末の通常バッジと本人試用はuser_trialで後確認。自宅PC・実データ不使用。

## 統合と確認結果

- 初回実装のHTML同期後 09f2b29534e64cc8d06615c465f8350997c92206 でガバナンス検査が終了1。TASK状態3項目を規定の値に訂正。製品・試験の変更なし。
- 初回製品候補 40c71234dc424a3f01a458deb8ea91ea9d5d86b5（当担当 GPT-6.3 Astra／Medium、1/7）合格。製品の自力修正・支援・CI再試行なし。正式試験・レビュー・統合前の共通読取版は適用版と一致。
- 合成データの再読込で修正前は100円・0円への誤保存、修正後は234円の維持と2.5e2への訂正で250円の保存を確認（repro.log、after.log）。両画面で端数・極小値・安全整数超過の保存内容不変と訂正を回帰試験に追加。
- 対象5ファイル193件、全体43ファイル925件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・書式・launcher鮮度・差分・ガバナンス、Windows隔離Edgeのfile:// 6画面がすべて終了0。通信・コンソールエラー・画面エラー0（results.txt、final-portable.log）。
- 独立実装レビュー第1回、別担当 GPT-6.3 Astra／Medium が読み取り専用で候補全4ファイルと同一SHAの証拠を照合し、必須0件・任意0件。緩和なしで承認（review.txt）。前後のHEADと作業状態の記録はSHA-256 AA5CA71AC8BD5642306F6942608C516349DB88506677AB62060164E4740CA55A で一致。
- [候補指定CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49053008437) 成功、終了0。[製品PR #149](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/149) を 970c332b328243fa6fa56640d6d0a3f587d033ae でMain統合。候補と統合版のtreeは e85d5915106d59f43a840fb2c39923d8ab05a27e で一致。統合版の対象193件・全体925件・launcher鮮度を再確認し全て終了0。
- 記録枝は本票のみのため製品試験・レビュー・CI結果を再利用。両端末の開発版・最新版・Main版の通常バッジと本人試用はuser_trial。自宅PC・実データ不使用。
