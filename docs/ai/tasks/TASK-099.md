---
schema: 1
id: TASK-099
title: "家計簿の整数欄で小数円や回数が丸められて保存されるのを防ぐ"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-099
touches_paths: ["src/modules/budget/budget-view.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-099.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジと本人試用を後確認"
shared:
---

# TASK-099｜家計簿の整数入力を保存前に正確に検証する

- 独立レビュー要。入力と異なる金額の保存を防ぐため、別担当 GPT-6.3 Astra／Medium を delegate_task で手配。読み取り専用で試験済み候補の全差分と証拠を照合し、必須0件・前後の git status 一致を確認する。
- Main 0412098d732da8d9dddf342c0338cbb681e1fd22 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を確認。停止対象を除く76件にREADYなし。新規、共通直接適用。適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md と RULES.md。
- 着手解釈：Windowsの隔離Edgeで月間世帯生活費234円を保存後、100.000000000000001が100円、1e-400が0円として保存された。安全整数超過でも画面内で訂正を促せず例外になる。DATA_MODELの整数条件を満たすよう家計簿の手取り・簡易生活費・費目追加と編集の整数欄で元の文字列を検証する。不正時は保存せず訂正でき、整数になる指数表記・通常の整数・連動・負担割合・計算・保存形式を維持する。合成データで対象・全体・個別・必須検査、Windows file://、CI、統合版を確認。
- 進行役の一貫対応依頼。担当セッション方式、当担当 GPT-6.3 Astra／Medium が実装・試験・レビュー手配・製品枝と記録枝のpush・PR・機械門合格後の両Main統合を担当。初回1/7、自力修正未使用。
- Main管理はノートPC。登録Developmentのrepos・Git管理先・専用work配下のcheckout・tmp・cache・evidenceの実体と空きを照合。証拠保全後に専用作業領域を撤収。両端末の各段階の通常バッジと本人試用はuser_trialで後確認。自宅PC・実データ不使用。

## 統合と確認結果

- 初回候補 aae7262c2f108bb09bab1262257941d995fba061（1/7、当担当 GPT-6.3 Astra／Medium）合格。自力修正・支援未使用。正式試験・レビュー・統合前の共通読取版は適用版と一致。
- 修正前の合成データで誤保存2件と安全整数超過の画面例外を確認。修正後は3入力とも234円を維持し、2.5e2に訂正すると250円を保存（before2.log、after3.log）。ポータブル試験に保存データ・世代の不変と訂正の回帰確認を追加。
- 対象5ファイル143件、全体43ファイル925件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・書式・launcher鮮度・差分・ガバナンス、Windows隔離Edgeのfile:// 6画面がすべて終了0。実行時通信・コンソールエラー・画面エラー0（results.txt、portable.log）。
- 別担当 GPT-6.3 Astra／Medium の読み取り専用独立レビューは全4ファイル・同一SHAの証拠を確認して必須0件、任意0件（review.txt）。前後とも未変更。HEADとgit statusの記録は両方ともSHA-256 81f7bc709483cfefa5983d3682baa46f6c974c263142bcd12afeee79db8911d2（status-before.txt、status-after.txt）。
- [候補指定CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49048211827) 成功、終了0。[製品PR #147](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/147) を c70ecf35d43c61c2a18dd2028f61f28915e4a4ff でMain統合。候補と統合版のtreeは af003f0c64b56d00a214b934189848077218136e で一致。統合版の対象143件・全体925件・launcher鮮度を再確認し全て終了0（main-target.log、main-full.log、main-launcher.log）。
- 記録枝は本票のみのため製品試験・レビュー・CI結果を再利用。user_trialとして両端末の開発版・最新版・Main版の通常バッジ起動と代表操作、本人試用を後確認。自宅PC・実データ不使用。
