---
schema: 1
id: TASK-135
title: "本人専用同期版で家計簿・給与計算・月末確定を編集する"
kind: fix
status: REVIEW
mode: strict
risk: high
owner:
branch: work/TASK-135
touches_paths: ["src/app/web/editor.ts","src/app/web/sync.ts","src/app/web/style.css","src/modules/budget/budget-view.ts","src/modules/month-end/month-end-view.ts","tools/test-web.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-135.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PENDING_REMOTE_CI
next_action: "同一候補のCIと統合確認。実環境の切替は別判定。"
shared:
---

# TASK-135｜本人専用同期版の編集画面

- 基点 f43347504dc9e15f01997885c2703f7d3b5544ac。共通適用・読取 bee4dff189a39e065ddb615f8a01bdd53e4e88b9 AGENTS.md・RULES.md。担当セッション方式。本人指示で修正、試験、独立レビュー、作業枝pushとMain統合。TASK-110の再開ではなくTASK-116後の通常画面の不足を補う。
- 認証後のオンライン画面で既存編集機能を使用。確定版を条件に保存し再取得。切断時は編集不可。旧保存・実データ・非公開設定は差分に含めない。
- 初回レビューの過去月維持と保存試験不足を修正。家計の競合拒否・再取得、給与の保存、過去月の下書き・初版・訂正をEdge合成試験で確認。更新後の配布物を含む7ファイルの独立再レビュー必須0。候補アーカイブ SHA-256 569FD6E48DCABBE3BF3AAF5387B63CA6085335766627EE32192D7542E1DB9354。ビルド・配布物鮮度・型・Web・全体1042件・lint・整形の7工程終了0。実環境での起動と本人試用は未判定。
- CI 49474817876 は既存のACTIVE票と重複したため記録検査で停止。この票のみPR審査中（リモートCI待ち）に訂正。製品7点は同一。
