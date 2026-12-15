---
schema: 1
id: TASK-131
title: "収支の直接入力額を訂正したら古い整数エラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-131
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-131.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-131｜収支の直接入力額の訂正とエラー表示

- 独立レビュー要。本人指定と回帰防止のため全差分・候補SHAとVM原票を別担当が照合、必須0件で合格。基準Main f6f5b662effddcfac98f39dbbe0ec92834c9ff29。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合済み。READYなし。TASK-125は方式切替、129は計算条件、130は毎月の日。本件は入力方式を変えずに収支の直接入力額を訂正する操作。
- 共通直接適用・開始と試験前の最新読取版 ab69cf3a010f2a056ea51a433b7cd4bd47618471 の AGENTS.md・RULES.md。2026-12-15 10:43:09 JST Orca週間残62%。本人指定によりDEV-03・04のMediumと異なるGPT-6.3 Astra／Lowで実装と通常の独立レビュー。表示のみで自動試験で検出可能。統合直前の再確認はMedium。担当セッション方式で実装・VM試験・レビュー手配・push・両PRとMain統合許可。初回1・自力修正1、総枠7、以後DEV-03。
- 修正前は試験のみ追加したツリー 457fd0fc4a2f793973df5e1c5f78d3c600f2a834 で直接入力額を3.5から20に訂正しても旧整数エラーが1件残った（期待0、Windows VMのWeb試験終了1）。
- 直接入力額の変更時に古いエラーを消す。小数の拒否、再確認、確定前の版維持、方式切替を維持する。合成データのみでWeb・対象・全体・merge_check・個別・単一HTMLと統合後再試験。原票保全後に専用資材を退避。通常バッジと本人試用は後確認。

- 初回 74dc2d9ab33c6de3d9841e68dfac3e11031e0b7b はWeb・対象63件・全体1042件・型・lintが終了0。製品ソースの分割代入が必須の整形条件に不適合（format:check 終了1）。VMのPrettier出力に従い、製品側の改行と末尾カンマだけを自力修正。試験・判定条件は不変。直系2件目、残5、自力修正済み、支援未使用。

- 候補 32b0d2b5283f943dc22e470c32926dd7eceaf71c（2件目、残5）。Windows VMでWeb、対象63件、全体1042件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・整形・launcher・ビルド・Edge単一HTML、差分検査が終了0。原票とアーカイブ23点を照合。
- 正式DEV-04は本人指定の codex exec -m gpt-6.3-astra、Low、read-only、--ephemeral で終了0。必須0件・任意0件。レビュー時の共通版は適用版と同じ。

- 統合直前の枝先 2222fbd79b04cb67baff4eb9ab5c0dcd382f9439 は判定記録のみ追加。給与試験後のEdge残存7件で単一HTMLが初回終了1。解消・排他再確認後に同一アーカイブの全13工程が終了0。CI成功。独立再照合は同じ指定コマンドのMedium、読み取り専用・一時セッションで終了0、必須0件・任意0件。
- 製品PR #211 をMain f43347504dc9e15f01997885c2703f7d3b5544ac に統合。枝先と同一ツリー。再開・統合後確認・記録統合前に共通最新版 bee4dff189a39e065ddb615f8a01bdd53e4e88b9 の AGENTS.md・RULES.md を照合。開始時の適用版と候補履歴を維持。
- 2026-12-15 統合後のWindows VMで合成データによりWeb、対象63件、全体1042件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・整形・launcher・ビルド・Edge単一HTML6経路の全13工程が終了0。原票回収時のSSH切断（終了255）後に再接続し、統合前再試験と統合後のログ各13点・アーカイブ各1点のSHA-256がPCとVMで一致。VMの専用checkoutとtmp/post131撤収確認済み。証拠はDevelopment/work/Personal-Finance-Planner/TASK-131/evidenceに保全。通常バッジ・実機・本人試用は後確認。
