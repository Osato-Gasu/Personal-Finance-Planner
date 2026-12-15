---
schema: 1
id: TASK-138
title: "繰り返し収支の内訳額を訂正した後に残る整数エラーを消す"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-138
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-138.md"]
verification: PENDING
runtime: PENDING_USER_TRIAL_LATER
ci: PENDING_REMOTE_CI
next_action: "共用VMで正式試験、独立レビュー"
shared:
---

# TASK-138｜繰り返し収支の内訳額訂正

- 2026-12-16 08:20 JST巡回指示。基準Main 161efc3421d884ea29b42e6da20b289e4143df26。共通直接適用・最新読取 bee4dff189a39e065ddb615f8a01bdd53e4e88b9 AGENTS.md・RULES.md。入口、PROJECT、BACKLOG、TASK、枝、PRを照合。READYなし。TASK-127の行削除、125の方式切替、131の直接額訂正とは別。担当セッション方式で実装・試験・独立レビュー手配・push・両PRとMain統合許可。
- 合成Webで内訳額2.5円を拒否後、同じ行を20円に訂正して合計が20円に更新されても旧エラーが1件残存（期待0、ホスト予備検証終了1）。内訳額入力時に旧表示を消し、確認時の再検証、確定前の保存版、訂正後の合計・繰り返し収支の保存を維持。保存処理は変更しない。
- 同期版のため厳格運用。表示のみで回帰検出可能、本人指定により実装と通常の独立レビューはAstra Low、統合直前Medium。先行中は別担当が全差分とホスト原票を予備照合。正式判定では全差分・候補SHA・VM原票を照合し必須0件。初回1・自力修正1、総枠7、以後DEV-03。Windows VMでWeb、貯金表、全体、merge_check、制度別、Edge単一HTML、統合後も再試験。実起動と本人試用は後確認。
