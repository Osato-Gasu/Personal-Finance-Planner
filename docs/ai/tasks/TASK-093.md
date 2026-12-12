---
schema: 1
id: TASK-093
title: "追加返済で完済した後の同月の通常返済を予算不足から除外する"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-093
touches_paths: ["src/domain/repayment.ts", "tests/repayment.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-093.md"]
verification: NOT_RUN
runtime: PENDING
ci: PENDING_REMOTE_CI
next_action: "候補の試験・独立レビュー・CI・統合と後確認"
shared:
---

# TASK-093｜完済後の通常返済と予算不足

- 基点 main 5eef9eeda6fe3e80ef1cd21f9e53d2009f10fd8d。AGENTS.md・PROJECT・BACKLOG・製品資料・TASK・枝とPRを照合、READY 0件。TASK-051の返済試算、TASK-079の追加返済除外を維持。TASK-091は停止のまま。共通直接適用・読取 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md／RULES.md。
- 独立実装レビュー要。予算と実充当の計算に関わるため全差分・試験証拠と同期HTMLを確認する。巡回の再開指示で対象と合格条件を確定。DEV-03担当セッション方式、初回実装・検証と候補管理は当担当（GPT-6.3 Astra／Medium）。実装、別の読み取り専用レビュー起動、作業枝と完了記録枝のpush・PR、両Main統合まで依頼済み。新規初回枠、自力修正未使用。
- ノートPCをMain管理・マージ担当とし、登録済みDevelopmentのwork内に専用checkout・tmp・cache・evidence、runに段階別の隔離配置。未pushは固定候補、push後は取得した作業枝、統合後はmainを照合。本人指示により自宅PCは不使用。ノートPCでバッジの対象を合成データ専用の隔離プロファイルで確認。開発PCは接続障害（HTTP 530）のため後確認TODO。実データ・通常プロファイル・本配備は対象外。
- 再現：基準2026年2月末、元本10万円、年利0%、通常予算0円、3月9日追加10万円で完済。初回通常2万円が3月25日なら通常実充当0円に対し不足2万円、4月25日なら不足0円。3月9日なら通常2万円を先に充当する。基点コードで合成3例を確認。
- 着手解釈：借入ごとに完済日の翌日以後の通常返済だけを計画額から除く。同日通常優先、別借入、未完済、月別上書き、追加返済、未充当額・利息・完済日・現預金の既存計算を維持。再現例で不足0円、同日と他借入は計画に残す。返済試験、全体、merge_check、Windows file://での表示と対照、独立レビュー、同一SHAのCIで確認する。
