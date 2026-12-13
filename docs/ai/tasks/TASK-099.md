---
schema: 1
id: TASK-099
title: "家計簿の整数欄で小数円や回数が丸められて保存されるのを防ぐ"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-099
touches_paths: ["src/modules/budget/budget-view.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-099.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "家計簿の保存拒否・訂正と回帰を検証し、独立レビューを行う"
shared:
---

# TASK-099｜家計簿の整数入力を保存前に正確に検証する

- 独立レビュー要。入力と異なる金額の保存を防ぐため、別担当 GPT-6.3 Astra／Medium を delegate_task で手配。読み取り専用で試験済み候補の全差分と証拠を照合し、必須0件・前後の git status 一致を確認する。
- Main 0412098d732da8d9dddf342c0338cbb681e1fd22 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を確認。停止対象を除く76件にREADYなし。新規、共通直接適用。適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md と RULES.md。
- 着手解釈：Windowsの隔離Edgeで月間世帯生活費234円を保存後、100.000000000000001が100円、1e-400が0円として保存された。安全整数超過でも画面内で訂正を促せず例外になる。DATA_MODELの整数条件を満たすよう家計簿の手取り・簡易生活費・費目追加と編集の整数欄で元の文字列を検証する。不正時は保存せず訂正でき、整数になる指数表記・通常の整数・連動・負担割合・計算・保存形式を維持する。合成データで対象・全体・個別・必須検査、Windows file://、CI、統合版を確認。
- 進行役の一貫対応依頼。担当セッション方式、当担当 GPT-6.3 Astra／Medium が実装・試験・レビュー手配・製品枝と記録枝のpush・PR・機械門合格後の両Main統合を担当。初回1/7、自力修正未使用。
- Main管理はノートPC。登録Developmentのrepos・Git管理先・専用work配下のcheckout・tmp・cache・evidenceの実体と空きを照合。証拠保全後に専用作業領域を撤収。両端末の各段階の通常バッジと本人試用はuser_trialで後確認。自宅PC・実データ不使用。
