---
schema: 1
id: TASK-094
title: "iDeCoの受取目標月が開始月より前の場合に家計連携の掛金・残額を未計算にする"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-094
touches_paths: ["src/domain/investment-contributions.ts", "tests/task-016.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-094.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "初回候補の対象試験・全体試験・独立レビュー・作業枝PR・手動CI起動"
shared:
---

# TASK-094｜iDeCoの掛金期間の逆転

- 独立実装レビュー要。家計連携の金額判定と共有関数を変更するため、全差分・同期HTML・試験証拠を別の読み取り専用 GPT-6.3 Astra／Medium で確認する。
- 基点 main e426ba57f131a256e274bbc9199d1e700ee61ec0。AGENTS.md、PROJECT、BACKLOG、製品資料、TASK 71件、作業枝、PR、CIを照合。READY 0件。共通直接適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md／RULES.md。
- 依頼によりDEV-03担当セッション方式、当担当 GPT-6.3 Astra／Medium が初回実装と検証を行う。実装、独立レビュー起動、作業枝push・PR・手動CI起動まで。以降の判定・統合指示は巡回。自宅PC不使用。開発PCのバッジ確認は接続障害（HTTP 530）解消後のTODO。本人試用・実データ・通常プロファイルは対象外。
- ノートPCの登録ルート内でGit実体・空きと専用work配下のcheckout、tmp、cache、evidenceを確認。段階別起動はrunの隔離配置。候補・証拠は保全し、統合・後確認と継続用途の解消後に撤収可否を確認。
- REQUIREMENTS.md の投資後手残り、PROJECTの合計整合、ideco.ts の目標月検証、TASK-016の未確定伝播を維持する。1960年12月生まれ・65歳目標・2026年1月開始の合成計画は保存形式に適合するが目標は2025年12月。開始前・開始月とも掛金0円、残額5万円と確定してしまう（修正前 task-016 31件中2件失敗、終了1、red.log）。
- 受入条件は、期間の逆転を期間外判定より先に検出し本人・世帯の掛金と投資後残額を未計算にすること。同月開始・終了なら前月0円、当月1万円、翌月0円を維持する。制度・保存・試算式は変更しない。対象、全体、関連スイート、merge_check、Windows file://、独立レビューで確認する。
初回候補（1／7）｜当担当｜実装済み、判定待ち。自力修正未使用。試験・レビュー前に共通両文書を同版で再照合。証拠は専用 evidence の checks.txt、review.md と段階別ログを参照。
