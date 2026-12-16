---
schema: 1
id: TASK-139
title: "貯金表の手動基準日を訂正した後に残る入力エラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-139
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-139.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：実機・本人試用を後確認"
shared:
---

# TASK-139｜貯金表の手動基準日訂正

- 2026-12-16 10:10 JST巡回指示。基準Main 189186336e807f4bca0804998b9525c914fb1d75。共通直接適用・最新読取 bee4dff189a39e065ddb615f8a01bdd53e4e88b9 AGENTS.md・RULES.md。入口、PROJECT、BACKLOG、TASK、枝、PRを照合。READYなし。TASK-126の自動参照切替、129の残高・警告ライン、136の単発取引日訂正とは別。担当セッション方式で実装・試験・独立レビュー手配・push・両PRとMain統合許可。
- 合成Webで手動の基準日を空欄にして保存確認で拒否後、2023-12-01に戻しても旧エラーが1件残存（期待0、ホスト予備検証終了1）。手動基準日入力時に旧表示を消し、確認時の再検証、確定前の保存版、訂正後の計算条件の保存を維持。保存処理は変更しない。
- 同期版のため厳格運用。表示のみで回帰検出可能、本人指定により実装と通常の独立レビューはAstra Low、統合直前Medium。先行中は別担当が全差分とホスト原票を予備照合。正式判定では全差分・候補SHA・VM原票を照合し必須0件。初回1・自力修正1、総枠7、以後DEV-03。Windows VMでWeb、貯金表、全体、merge_check、制度別、Edge単一HTML、統合後も再試験。実起動と本人試用は後確認。

- 初回候補 82d82318728a762bc0d9cb5d9c0197c404d30cd9（残6枠）。Windows VMで対象64件・全体1053件、Web、型・lint・整形・launcher、制度別4組、ビルド、Edge単一HTML6経路の全13工程終了0。原票13件・アーカイブSHA-256一致。予備・正式独立DEV-04は各必須0・任意0。T3別担当のGPT-6.3 Astra Lowが読み取り専用で全差分・再現と正式VM原票・アーカイブを照合。共通最新読取版は適用版と同一。

- 2026-12-16 製品PR #226、統合直前のT3読み取り専用Astra Medium再照合は必須0・任意0。枝先 66e28f415161c56c2df13c672983dec9ce0b1bac のGovernance CI 49701139503成功。統合Main 03e4652cf07609d6666bcf21702998056131bce7 と同一ツリー。統合後Windows VMで対象64件・全体1053件・Web・Edge単一HTML6経路を含む全13工程終了0。原票13件とアーカイブSHA-256一致。共通最新読取版は適用版と同一。統合後証拠はwork/資産管理/TASK-139/evidenceに保全。12:12 JST VM解放確認。実起動・本人試用は後確認。
