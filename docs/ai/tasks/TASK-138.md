---
schema: 1
id: TASK-138
title: "繰り返し収支の内訳額を訂正した後に残る整数エラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-138
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-138.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：実機・本人試用を後確認"
shared:
---

# TASK-138｜繰り返し収支の内訳額訂正

- 2026-12-16 08:20 JST巡回指示。基準Main 161efc3421d884ea29b42e6da20b289e4143df26。共通直接適用・最新読取 bee4dff189a39e065ddb615f8a01bdd53e4e88b9 AGENTS.md・RULES.md。入口、PROJECT、BACKLOG、TASK、枝、PRを照合。READYなし。TASK-127の行削除、125の方式切替、131の直接額訂正とは別。担当セッション方式で実装・試験・独立レビュー手配・push・両PRとMain統合許可。
- 合成Webで内訳額2.5円を拒否後、同じ行を20円に訂正して合計が20円に更新されても旧エラーが1件残存（期待0、ホスト予備検証終了1）。内訳額入力時に旧表示を消し、確認時の再検証、確定前の保存版、訂正後の合計・繰り返し収支の保存を維持。保存処理は変更しない。
- 同期版のため厳格運用。表示のみで回帰検出可能、本人指定により実装と通常の独立レビューはAstra Low、統合直前Medium。先行中は別担当が全差分とホスト原票を予備照合。正式判定では全差分・候補SHA・VM原票を照合し必須0件。初回1・自力修正1、総枠7、以後DEV-03。Windows VMでWeb、貯金表、全体、merge_check、制度別、Edge単一HTML、統合後も再試験。実起動と本人試用は後確認。

- 初回候補 21290071c7adde74ea8b38a438d4cca1b09cb15c（残6枠）。Windows VMで対象64件・全体1053件、Web、型・lint・整形・launcher、制度別4組、ビルド、Edge単一HTML6経路の全13工程終了0。原票13件・アーカイブSHA-256一致。予備・正式独立DEV-04は各必須0・任意0。委任先でcodex execは起動不可のため既存の運航決定に従いT3 delegate_taskで別担当のGPT-6.3 Astra Lowが読み取り専用で全差分・再現と正式VM原票・アーカイブを直接照合。CLIの--ephemeralは未使用。共通最新読取版は適用版と同一。

- 2026-12-16 製品PR #224、統合直前のT3読み取り専用Astra Medium再照合は必須0・任意0。枝先 bb599783eb13b7e7c6e352af5280aa61e5841540 のGovernance CI 49680560509成功。統合Main 10b0bb18a3823a8c7e7ab7525b5945ac8cd148ec と同一ツリー。統合後Windows VMで対象64件・全体1053件・Web・Edge単一HTML6経路を含む全13工程終了0。原票13件とアーカイブSHA-256一致。共通最新読取版は適用版と同一。TASK-138/evidenceに保全。10:09 JST VM解放確認。実起動・本人試用は後確認。
