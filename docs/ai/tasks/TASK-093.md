---
schema: 1
id: TASK-093
title: "追加返済で完済した後の同月の通常返済を予算不足から除外する"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-093
touches_paths: ["src/domain/repayment.ts", "tests/repayment.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-093.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：開発PCのバッジ確認と本人試用（通常の入口・プロファイル）を後確認"
shared:
---

# TASK-093｜完済後の通常返済と予算不足

- 基点 main 5eef9eeda6fe3e80ef1cd21f9e53d2009f10fd8d。AGENTS.md・PROJECT・BACKLOG・製品資料・TASK・枝とPRを照合、READY 0件。TASK-051の返済試算、TASK-079の追加返済除外を維持。TASK-091は停止のまま。共通直接適用・読取 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md／RULES.md。
- 独立実装レビュー要。予算と実充当の計算に関わるため全差分・試験証拠と同期HTMLを確認する。巡回の再開指示で対象と合格条件を確定。DEV-03担当セッション方式、初回実装・検証と候補管理は当担当（GPT-6.3 Astra／Medium）。実装、別の読み取り専用レビュー起動、作業枝と完了記録枝のpush・PR、両Main統合まで依頼済み。新規初回枠、自力修正未使用。
- ノートPCをMain管理・マージ担当とし、登録済みDevelopmentのwork内に専用checkout・tmp・cache・evidence、runに段階別の隔離配置。未pushは固定候補、push後は取得した作業枝、統合後はmainを照合。本人指示により自宅PCは不使用。ノートPCでバッジの対象を合成データ専用の隔離プロファイルで確認。開発PCは接続障害（HTTP 530）のため後確認TODO。実データ・通常プロファイル・本配備は対象外。
- 再現：基準2026年2月末、元本10万円、年利0%、通常予算0円、3月9日追加10万円で完済。初回通常2万円が3月25日なら通常実充当0円に対し不足2万円、4月25日なら不足0円。3月9日なら通常2万円を先に充当する。基点コードで合成3例を確認。
- 着手解釈：借入ごとに完済日の翌日以後の通常返済だけを計画額から除く。同日通常優先、別借入、未完済、月別上書き、追加返済、未充当額・利息・完済日・現預金の既存計算を維持。再現例で不足0円、同日と他借入は計画に残す。返済試験、全体、merge_check、Windows file://での表示と対照、独立レビュー、同一SHAのCIで確認する。

## 完了記録（2026-12-13）

- 初回候補 e96c07c0d2ae39f08f4d4aae6072668fec9bb6c7（1／7、担当セッション GPT-6.3 Astra／Medium）。完済当日までの通常・追加返済を計画額に含め、完済後の通常返済を除外。自力修正なし。共通適用版と試験・レビュー・統合時の最新読取版は上記と同じ（AGENTS.md／RULES.md）。
- 修正前は返済16件中2件失敗（終了1）。候補は返済16件、全体43ファイル907件、型検査・lint・書式・launcher鮮度・差分検査がすべて終了0。独立実装レビューは codex exec、GPT-6.3 Astra／Medium・読み取り専用・ephemeral、必須0件・任意0件で合格。証拠は専用 evidence の baseline.log、checks.txt、review.md。
- [手動CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49024637673) は同一候補で成功。[製品PR #135](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/135) の統合 SHA は b41c3cd7fad75ebfe3a2871666019034115f400f。候補と統合版の Git tree は一致。統合後も返済16件、全体43ファイル907件、launcher鮮度がすべて終了0（postmerge.txt）。
- ノートPCの専用スロットで未push版・作業枝再取得版は最新版バッジの複製、統合版はMainバッジの入口と相対配置を複製して起動。Mainの入口はハッシュ一致、呼出先の既定ブラウザー起動だけを新規の隔離Edgeプロファイル指定に変更。通常の配置・実データには触れていない。3段階とも HTML SHA-256 は 0AF982A5BCE664C6F0D01849EF230CE85AD503FC5A5009DE8552A48B88019D6E。各段階で Windows file:// 合成3件（3月25日・4月25日は通常不足なし、完済同日の3月9日は通常不足2万円）が合格、終了0。試算中のlocalStorage不変、ページエラー・外部通信なし。証拠は dev4.log、latest.log、main.log。
- 後確認TODO（巡回指示）：開発PCのバッジ確認（接続障害 HTTP 530 の解消後）と本人試用（通常の入口・プロファイル）。隔離試験を本人試用に算入しない。自宅PCは不使用。
