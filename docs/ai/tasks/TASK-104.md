---
schema: 1
id: TASK-104
title: "バックアップ通知間隔の小数が整数に丸められて保存されるのを防ぐ"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-104
touches_paths: ["src/modules/settings/settings-view.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-104.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ確認と本人試用を後確認"
shared:
---

# TASK-104｜設定画面のバックアップ通知間隔を正確に保存する

- 独立実装レビュー要。設定値の誤保存を防ぐため、試験済み候補の全差分と同じSHAの証拠を別担当 GPT-6.3 Astra／Medium が読み取り専用で照合し、必須指摘0件を条件とする。
- 基準Main 8e21f50d13096ad82ae133f5d5afddaa09e15858 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。READYなし、104未使用。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 再現。隔離Edgeで合成プランの通知間隔30日に 100.000000000000001 を入力し保存すると、再読込後100日となる。保存不変の試験が終了1（red.log）。TASK-099〜101とは別の設定画面の送信処理。
- 着手解釈。既存の1〜365日の整数条件を送信前に元の文字列で検証。端数は日本語で訂正を促して保存せず、整数を表す指数表記は通常通り保存。通知判定・保存形式・数値増減・保存中のロックを維持。対象・全体・個別試験、必須検査、Windows file://、CI、統合後確認を行う。
- 進行役の在庫補充依頼に基づく定型修正。担当セッション方式、当担当 GPT-6.3 Astra／Medium が実装・試験、指定の独立レビュー起動、両枝のpush・PR作成・合格後の両Main統合を担当。初回1/7、自力修正未使用。ノートPCでMain管理。登録Developmentのrepos・Git管理先・専用work/TASK-104のcheckout・tmp・cache・evidenceと空きを確認。証拠保全後に専用作業木と一時物を撤収。通常バッジと本人試用はuser_trial。自宅PC・実データ不使用。

## 統合と確認結果

- 初回候補 9a2613107df3225f2338950c31b56a627fb46c3d（当担当 GPT-6.3 Astra／Medium、1/7）合格。自力修正・支援なし。正式試験・独立レビュー・統合の各読取版は適用版と一致。
- 合成プランで修正前は端数入力後に100日へ変化（red.log、終了1）、修正後は再読込しても30日を維持（green.log、終了0）。Windows隔離Edgeのfile://試験で保存データ不変、1.5e1 の15日保存と再読込、保存中ロック、6画面を確認。外部通信・コンソールエラー・画面エラー0件（portable.log、終了0）。
- 対象4ファイル107件、全体43ファイル938件、制度77件、NISA68件、iDeCo86件、総合28件が合格。準備時のnpm探索失敗はプロセス内のPATH短縮で解消。型・lint・書式・ビルド・launcher鮮度・差分・ガバナンスを含め正式検査はすべて終了0（results.txt）。
- 独立実装レビューは別担当 GPT-6.3 Astra／Medium が読み取り専用で一時実行。候補の全4ファイルと同一SHAの証拠を確認し、必須0件・任意0件、終了0（review.txt）。
- [候補指定CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49070622853) 成功、終了0。[製品PR #157](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/157) を 760f05ef7fa9183e9c8e70e30a31c6d61d81ba0c でMain統合。候補と統合版のtreeは bce0cbd5cd40218cbea7eb34c5fb4604333e1e64 で一致。統合版で再現試験、対象107件、全体938件、launcher鮮度がすべて終了0。
- 記録枝は本票のみ。製品試験・独立レビュー・CI結果を再利用。通常バッジと本人試用は後確認TODO（user_trial）。自宅PC・実データ不使用。
