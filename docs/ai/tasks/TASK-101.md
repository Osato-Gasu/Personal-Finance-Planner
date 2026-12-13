---
schema: 1
id: TASK-101
title: "手取り計算の整数欄で端数が丸められて保存されるのを防ぐ"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-101
touches_paths: ["src/modules/take-home/take-home-view.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-101.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジと本人試用を後確認"
shared:
---

# TASK-101｜手取り計算の金額を保存前に検証する

- 独立実装レビュー要。保険料などの誤保存を防ぐため、別担当 GPT-6.3 Astra／Medium が試験済み候補の全差分と証拠を読み取り専用で確認。必須指摘0件が条件。
- 基準Main 258852785d28f4ae6df48d787309a322216704d5 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。READYなし。投資画面とは別の手取り画面固有の保存処理。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 着手解釈：Windows隔離Edgeの合成プランで手入力の年間健康保険料（初期null）に100.000000000000001、1e-400を順に入力すると保存値は100円、0円となり、保存不変試験が終了1（red.log）。DATA_MODELの安全整数条件に従い、手取りの共通整数入力で変換前に検証し、誤保存を防ぎ訂正を促す。空欄の0／null、整数の指数表記、増減、計算・保存形式を維持。保存不変と訂正の回帰、対象・全体・個別試験、必須検査、Windows file://、CI、統合後確認を行う。
- 進行役の依頼による担当セッション方式。当担当 GPT-6.3 Astra／Medium が実装・試験、指定の独立レビュー起動、製品枝と記録枝のpush・PR作成・合格後の両Main統合を担当。初回1/7、自力修正未使用。
- Main管理はノートPC。登録Development内のrepos・Git管理先・専用workのcheckout・tmp・cache・evidenceと空きを確認。通常バッジと本人試用はuser_trial。自宅PC・実データ不使用。

## 統合と確認結果

- 初回候補 000021bf6fe6b6763789ed26981f8e7cecf0212a（当担当 GPT-6.3 Astra／Medium、1/7）合格。自力修正・支援・CI再試行なし。正式試験・レビュー・統合前の共通読取版は適用版と一致。
- 対象5ファイル159件、全体43ファイル925件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・書式・launcher鮮度・差分・ガバナンスの終了コードはすべて0（results.txt）。Windows隔離Edgeのfile:// 6画面も終了0、外部通信・コンソールエラー・画面エラー0（portable.log）。端数・極小値・安全整数超過で保存内容と入力値を維持し、2.5e2への訂正で250円を保存。空欄の0と増減も確認。
- 第1回独立実装レビュー（別担当 GPT-6.3 Astra／Medium、読み取り専用・一時実行）は全4ファイルと同一候補の証拠を照合し、必須0件・任意1件で合格、終了0（review.txt）。空欄をnullで保存する雇用保険賃金欄のブラウザー試験追加は見送り。既存分岐を維持し、必須条件の緩和なし。
- [候補指定CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49056319997) 成功、終了0。[製品PR #151](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/151) を a763e146bc2c2437defd499957aaf3192d1d0960 でMain統合。候補と統合版のtreeは 17ecf98d890b4326b44acd092c1d97b694b3168d で一致。統合版の対象159件・全体925件・launcher鮮度を再確認し全て終了0。
- 記録枝は本票のみで製品差分がないため製品試験・独立レビュー・CI結果を再利用。両端末の開発版・最新版・Main版の通常バッジと本人試用はuser_trial。自宅PC・実データ不使用。
