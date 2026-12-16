---
schema: 1
id: TASK-140
title: "貯金表で対象メンバーを元に戻した後に残る変更禁止エラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-140
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-140.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：実機・本人試用を後確認"
shared:
---

# TASK-140｜貯金表の対象メンバー訂正

- 2026-12-16 12:00 JST巡回指示。基準Main fe5afc9bd7f128dcd0ba2dec15dac339012fe12e。共通直接適用・最新読取 bee4dff189a39e065ddb615f8a01bdd53e4e88b9 AGENTS.md・RULES.md。入口、PROJECT、BACKLOG、TASK、枝、PRを照合。READYなし。TASK-139の手動基準日、121のファイル選択とは別。担当セッション方式で実装・試験・独立レビュー手配・push・両PRとMain統合許可。
- 合成Webで比較用データ保存後に相手への変更が拒否され、本人に戻しても旧エラーが1件残存（期待0、ホスト予備検証終了1）。対象メンバー選択変更時に旧表示を消し、確認時の再検証、確定前の保存版、再確認の見送りと既存の取込を維持。保存処理は変更しない。
- 同期版のため厳格運用。表示のみで回帰検出可能、本人指定により実装と通常の独立レビューはAstra Low、統合直前Medium。先行中は別担当が全差分とホスト原票を予備照合。正式判定では全差分・候補SHA・VM原票を照合し必須0件。初回1・自力修正1、総枠7、以後DEV-03。Windows VMでWeb、貯金表、全体、merge_check、制度別、Edge単一HTML、統合後も再試験。実起動と本人試用は後確認。

- 初回候補 dbfc2dc8396ff0abad91f246cc92de5529326a0a。ホスト再現はred.log（repro.logは試験作成中の変数重複で判定外）。修正後Web・対象64件・全体1053件・型・lint・整形終了0。T3 Astra Low独立予備レビュー必須0・任意1。任意指摘の本文見出しを修正。製品・試験変更なし、正式VM試験は順番待ち。

- 正式試験版 b84b8405700033e77247c643c7612035e518256f（初回の記録のみ修正、残6枠）。Windows VMでWeb、貯金表64件、全体1053件、型・lint・整形・launcher、制度別4組、ビルド、Edge単一HTML6経路の全13工程終了0。T3別担当Astra Low読み取り専用の正式DEV-04必須0・任意0。全差分、原票13件のハッシュ、アーカイブ全504ファイル一致。共通最新読取版は適用版と同一。

- 2026-12-16 製品PR #228、枝先42ba70d95137edc28c208b16b1821aa2eb47335b。統合直前のT3読み取り専用Astra Medium再照合は必須0・任意0。Governance CI 49725865492は14:41 JST成功。統合Main ec08db5ab6a0c95458925e6c2df6324bcd366c1b と同一ツリー。統合後Windows VMで貯金表64件・全体1053件、Web・Edge単一HTML6経路を含む全13工程終了0。原票13件とアーカイブのSHA-256一致。証拠はwork/資産管理/TASK-140/evidence。15:16 JST共用VM解放。実起動・本人試用は後確認。
