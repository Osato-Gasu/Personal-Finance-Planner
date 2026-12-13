---
schema: 1
id: TASK-105
title: "実支給明細の賞与額に小数円を入力しても整数に丸めて保存しない"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-105
touches_paths: ["src/modules/take-home/take-home-view.ts", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-105.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "候補の試験と独立レビュー、CI、統合後確認"
shared:
---

# TASK-105｜賞与の実支給明細を保存する前に元の入力を検証する

- 独立実装レビュー要。金額と支給確認状態の誤保存を防ぐため、別担当 GPT-6.3 Astra／Medium が試験済みSHAの全差分・証拠を読み取り専用で照合。必須指摘0件が条件。
- 基準Main 7fb823c67d8a30b7d15bed46bbb11a8e7270a3c4。入口・PROJECT・BACKLOG・DELIVERY_PLAN・TASK全83件を確認。READYなし、091は上限停止・後継092はDONE。071・101・104はDONE。作業枝・PR・担当の重複なし。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 合成データの隔離Edgeで再現。年額由来の賞与を再入力する際、100.000000000000001 円で保存すると再読込後に950000円・unverifiedから100円・enteredへ変化（red.log、保存不変の検査が終了1）。TASK-101の共通変更処理を通らない実支給明細の送信が対象。
- DATA_MODEL.md の支給確認状態を維持。1円以上の安全整数を元の文字列で検証し、端数は日本語で訂正を促して保存せず、日付を保つ。正しい金額に直した後の保存・再読込・保険区分再確認と計算を確認。保存形式・計算・通常入力・増減は変更しない。
- 進行役の振り分け確認済み。担当セッション方式、当担当 GPT-6.3 Astra／Medium が実装、対象・全体・個別試験、必須検査、Windows file:// と統合後確認を担当。独立レビュー起動、両枝のpush・PR、合格後の両Main統合許可あり。候補指定CIを追加。初回1/7、自力修正未使用。
- ノートPCでMain管理。登録Developmentのrepos・Git管理先・専用workのcheckout、tmp、cache、evidenceと空きを確認。証拠を保全し一時物を撤収。通常バッジと本人試用は後確認TODO（user_trial）。自宅PC・実データ不使用。
