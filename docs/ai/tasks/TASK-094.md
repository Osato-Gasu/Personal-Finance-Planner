---
schema: 1
id: TASK-094
title: "iDeCoの受取目標月が開始月より前の場合に家計連携の掛金・残額を未計算にする"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-094
touches_paths: ["src/domain/investment-contributions.ts", "tests/task-016.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-094.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：開発PCのバッジ確認と本人試用（通常の入口・プロファイル）を後確認"
shared:
---

# TASK-094｜iDeCoの掛金期間の逆転

- 独立実装レビュー要。家計連携の金額判定と共有関数を変更するため、全差分・同期HTML・試験証拠を別の読み取り専用 GPT-6.3 Astra／Medium で確認する。
- 基点 main e426ba57f131a256e274bbc9199d1e700ee61ec0。AGENTS.md、PROJECT、BACKLOG、製品資料、TASK 71件、作業枝、PR、CIを照合。READY 0件。共通直接適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md／RULES.md。
- 依頼によりDEV-03担当セッション方式、当担当 GPT-6.3 Astra／Medium が初回実装と検証を行う。実装、独立レビュー起動、作業枝push・PR・手動CI起動まで。以降の判定・統合指示は巡回。自宅PC不使用。開発PCのバッジ確認は接続障害（HTTP 530）解消後のTODO。本人試用・実データ・通常プロファイルは対象外。
- ノートPCの登録ルート内でGit実体・空きと専用work配下のcheckout、tmp、cache、evidenceを確認。段階別起動はrunの隔離配置。候補・証拠は保全し、統合・後確認と継続用途の解消後に撤収可否を確認。
- REQUIREMENTS.md の投資後手残り、PROJECTの合計整合、ideco.ts の目標月検証、TASK-016の未確定伝播を維持する。1960年12月生まれ・65歳目標・2026年1月開始の合成計画は保存形式に適合するが目標は2025年12月。開始前・開始月とも掛金0円、残額5万円と確定してしまう（修正前 task-016 31件中2件失敗、終了1、red.log）。
- 受入条件は、期間の逆転を期間外判定より先に検出し本人・世帯の掛金と投資後残額を未計算にすること。同月開始・終了なら前月0円、当月1万円、翌月0円を維持する。制度・保存・試算式は変更しない。対象、全体、関連スイート、merge_check、Windows file://、独立レビューで確認する。

## 完了記録（2026-12-13）

- 初回候補 ec4f4a7c0974b4f4194fe973e556e77ed1638519（1／7、担当セッション GPT-6.3 Astra／Medium）は合格。自力修正なし。継続指示で製品とDONE記録のMain統合まで許可。再開・試験・レビュー・統合時の共通読取版は適用版と同じ fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md／RULES.md。
- 受取目標月と開始月の逆転を期間外判定の前に検出し、本人と世帯の掛金・投資後残額を未計算にした。開始月と終了月が同じ場合の当月掛金と前後月の0円は維持。
- 修正前は対象31件中2件失敗（終了1）。修正後は対象31件、全体43ファイル912件、iDeCo 86件、総合28件、NISA 68件、制度77件、型・lint・書式・起動用HTML鮮度・差分・ガバナンス検査がすべて終了0。独立レビューは codex exec、GPT-6.3 Astra／Medium、読み取り専用・ephemeral、必須0件・任意0件で合格。証拠は red.log、checks.txt、review.md。
- [手動CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49028966351) は同一候補で成功。基点からの先行更新なし。[製品PR #137](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/137) を 679e9d41142205a1dd65d499f7a832cafe1812b9 でMain統合。候補と統合版のGit treeは一致。統合後も対象31件・全体43ファイル912件・起動用HTML鮮度がすべて終了0（postmerge.txt）。
- ノートPCで未push版・作業枝再取得版・Main統合版の3段階を専用配置のWindows Edgeで確認。Mainはバッジ入口をハッシュ一致で複製し、相対配置を維持して呼出先のブラウザーを隔離プロファイルに限定。HTML SHA-256 は3段階とも 094F970567477327438951FA970C09E3A37593F5336150B369C21636D8213EA1。合成データで正常時は掛金1万円・投資後残額4万円、逆転時はどちらも未計算。各2例合格、終了0（dev3.log、latest.log、main.log）。旧保存先への投入で対照が成立しなかった初期確認は除外し、現行の隔離IndexedDBで確認した。実データ・通常配置は変更していない。
- 後確認TODO（user_trial）：接続障害（HTTP 530）解消後の開発PCバッジ確認と、通常の入口・プロファイルによる本人試用。隔離確認は本人試用に含めない。自宅PCは不使用。
