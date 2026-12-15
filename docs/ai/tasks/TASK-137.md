---
schema: 1
id: TASK-137
title: "繰り返し収支の開始月を訂正した後に残る基準月エラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-137
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-137.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：実機・本人試用を後確認"
shared:
---

# TASK-137｜繰り返し収支の開始月訂正

- 2026-12-16 06:04 JST巡回指示。基準Main ca03fa895ccd57d6738d47b4f59bb1ac5b9b2f38。共通直接適用・最新読取 bee4dff189a39e065ddb615f8a01bdd53e4e88b9 AGENTS.md・RULES.md。入口、PROJECT、BACKLOG、TASK、枝、PRを照合。READYなし。TASK-136の単発取引日、130の毎月の日とは別。担当セッション方式で実装・試験・独立レビュー手配・push・両PRとMain統合許可。
- 合成Webで基準月2023-12より前の2023-11を拒否後、開始月を元の有効月に戻しても旧エラーが1件残存（期待0、ホスト予備検証終了1）。開始月入力時に旧表示を消し、確認時の再検証、確定前の保存版、訂正後の繰り返し収支の保存を維持。保存処理は変更しない。
- 同期版のため厳格運用。表示のみで回帰検出可能、本人指定により実装と通常の独立レビューはAstra Low、統合直前Medium。別担当が全差分・候補SHA・VM原票を照合し必須0件。初回1・自力修正1、総枠7、以後DEV-03。Windows VMでWeb、貯金表、全体、merge_check、制度別、Edge単一HTML、統合後も再試験。実起動と本人試用は後確認。

- 初回候補 c2219a33a22a6c4921bc0bafe2ffae16526c8fe3（残6枠）。ホスト再現は変数名の重複を解消した後のrepro.log。Windows VMで対象64件・全体1053件、Web、型・lint・整形・launcher、制度別4組、ビルド、Edge単一HTML6経路の全13工程終了0。原票13件・アーカイブ501ファイル一致。独立DEV-04は codex exec -m gpt-6.3-astra Low read-only --ephemeral 終了0、必須0・任意0。共通最新読取版は適用版と同一。

- 2026-12-16 製品PR #222、統合直前Medium独立再照合は終了0、必須0・任意0。枝先 b8d2f5b09aec429b55f6d425f301ebb203b52e97 のGovernance CI 49662826148成功。統合Main fe9ec259160ab3c4a255237755a19da7312d9a92 と同一ツリー。統合後Windows VMで対象64件・全体1053件・Web・Edge単一HTML6経路を含む全13工程終了0。原票13件とアーカイブSHA-256一致。共通最新読取版は適用版と同一。TASK-137/evidenceに保全。実起動・本人試用は後確認。
