---
schema: 1
id: TASK-136
title: "単発収支の取引日を訂正した後に残る基準日エラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-136
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-136.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：実機・本人試用を後確認"
shared:
---

# TASK-136｜単発収支の取引日訂正

- 2026-12-16 04:10 JST巡回指示。基準Main 0eed66be57fc92ede1dfe94ed9db7991057930a4。共通直接適用・最新読取 bee4dff189a39e065ddb615f8a01bdd53e4e88b9 AGENTS.md・RULES.md。入口、PROJECT、BACKLOG、TASK、枝、PRを照合。READYなし。TASK-122の削除表示、131の直接額とは別。担当セッション方式で実装・試験・独立レビュー手配・push・両PRとMain統合許可。
- 合成Webで基準日2023-12-01と同日の単発を拒否後、2024-02-29に直しても旧エラーが1件残存（期待0、ホスト予備検証終了1）。取引日入力時に旧表示を消し、確認時の再検証、確定前の保存版、訂正後の金額・日付の保存を維持。保存処理は変更しない。
- 同期版のため厳格運用。表示のみで回帰検出可能、本人指定により実装と通常の独立レビューはAstra Low、統合直前Medium。別担当が全差分・候補SHA・VM原票を照合し必須0件。初回1・自力修正1、総枠7、以後DEV-03。Windows VMでWeb、貯金表、全体、merge_check、制度別、Edge単一HTML、統合後も再試験。実起動と本人試用は後確認。

- 初回候補 de1c1aa8bc490448ca688651bc40cf6e93afadb3（残6枠）。Windows VMで対象64件・全体1053件、Web、型・lint・整形・launcher、制度別4組、ビルド、Edge単一HTML6経路の全13工程が終了0。原票13件・アーカイブ照合済み。独立DEV-04は codex exec -m gpt-6.3-astra Low read-only --ephemeral。共通本文参照先の相違で技術合格後に正式判定を保留。適用版と同じ最新共通両原本のGit blob一致を確認し、同一候補の独立再照合で正式合格、終了0、必須0・任意0。

- 2026-12-16 製品PR #220、統合直前Medium独立再照合は終了0、必須0・任意0。枝先 05ec09b32fccfc1c7f3863d22f2e01945fde062a のGovernance CI 49639167872成功。統合Main 4743fc05fd1d745634776383ddff8deb911feee6 と同一ツリー。統合後Windows VMで対象64件・全体1053件・Web・Edge単一HTML6経路を含む全13工程終了0。原票13件とアーカイブSHA-256一致。共通最新読取版は適用版と同一。TASK-136/evidenceに保全。実起動・本人試用は後確認。
