---
schema: 1
id: TASK-107
title: "返済計画の元本などの整数欄で端数が丸められて試算されるのを防ぐ"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-107
touches_paths: ["src/modules/overview/repayment-view.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-107.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ確認と本人試用を後確認"
shared:
---

# TASK-107｜返済計画の整数入力

- 独立実装レビューは必須。金額入力と単一HTMLに関わるため、実装・進行とは別の GPT-6.3 Astra／Medium が delegate_task で試験済みSHAの全差分と証拠を読み取り専用で確認し、必須0件を条件とする。
- 基準Main ebbc381c3c03bd58e3db1649c99bb918983944e7。入口・PROJECT・BACKLOG・製品規定・TASK・枝・稼働・PRを照合。READYと重複なし。091の候補上限は維持。共通直接適用、適用・読取版は ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 着手解釈：合成元本 1200.00000000000001 と 1e-400 がそれぞれ1200円と0円に化けるため、返済計画の整数欄は入力文字列から正確な整数にできる場合だけ試算する。端数では結果を出さず、正しい整数・整数相当の指数表記・0・任意欄の空欄継承・年利の小数・計算式・保存領域を維持する。
- 担当セッション方式。初回実装・試験は当担当 GPT-6.3 Astra／Medium。初回1/7、対象内の製品不具合なら自力修正1回、以降DEV-03。対象・全体・個別・merge_check・ビルド・Windows file:// の自己検証に加え、生成物を含むため候補指定CIと統合後確認を行う。
- ノートPCでMain管理。登録Development配下のrepos・専用work/TASK-107のcheckout・tmp・cache・evidenceと空きを確認。合成データと隔離プロファイルのみ。実装・レビュー起動・両枝pushとPR・機械門合格時の両Main統合許可あり。通常バッジと本人試用は後確認（user_trial）、自宅PC確認なし。証拠保全後に専用作業木・一時物を撤収する。

## 統合と確認結果

- 初回候補 d02ba381e12ac84f106afac110a70747561dd948（当担当 GPT-6.3 Astra／Medium、1/7）合格。自力修正・支援なし。正式試験・レビュー・統合前の共通読取版は適用版と一致。
- 修正前は隔離Edgeで元本 1200.00000000000001 と 1e-400 のどちらも試算結果を表示し、拒否を期待した試験が各終了1（red-decimal.log、red-underflow.log）。切替準備には空の合成領域用の記録を使用。修正後は両方を拒否し、0円・1.2e3の正常値への復帰と台帳不変を確認。月額上書きでも端数、負数、安全整数超過、整数相当の小数・指数、0、空欄の計8件が合格。
- 対象3ファイル89件、全体43ファイル944件、制度77件、NISA68件、iDeCo86件、総合28件、型・lint・書式・ビルド・launcher鮮度・差分・ガバナンス・Windows Edge file:// が終了0（results.txt）。6画面で外部通信・コンソールエラー・画面エラー各0件。
- delegate_task 経由の別担当 GPT-6.3 Astra／Medium が読み取り専用で同一SHAの全4ファイル差分・試験証拠とログハッシュを照合。必須0件、任意0件で合格（review-summary.txt）。
- [候補指定CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49084766542) 成功（終了0）。[製品PR #163](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/163) を 5a62ed3321bedb37b281c52f3d0b8f3b3abb064f でMain統合。候補と統合版のtreeは 90f81dc629642b03a44ea1ce4a708c2191e1c594 で一致。統合後の対象89件、全体944件、launcher鮮度、返済画面と全経路の隔離Edge試験も終了0（main-*.log）。
- DONE記録は本票のみ。製品差分がないため製品試験・レビュー・CIの証拠を再利用。通常バッジ確認・本人試用は後確認（user_trial）。
