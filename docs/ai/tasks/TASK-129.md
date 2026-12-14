---
schema: 1
id: TASK-129
title: "貯金表の計算条件で金額を訂正したら古い整数エラーを消す"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-129
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-129.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PENDING_REMOTE_CI
next_action: "記録更新後のCI確認と統合後再試験"
shared:
---

# TASK-129｜計算条件の金額訂正とエラー表示

- 独立レビュー要。本人指定と回帰防止のため全差分・候補SHAとVM原票を別担当が照合、必須0件で合格。基準Main 53a4464e28977a5d7d4f8060e36de200112b1ece。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合済み。READYなし。TASK-126は方式変更、128は取込条件。本件は計算条件で方式を変えずに金額を訂正する操作。
- 共通直接適用・開始と試験前の最新読取版 ab69cf3a010f2a056ea51a433b7cd4bd47618471 の AGENTS.md・RULES.md。2026-12-15 05:38:46 JST Orca週間残77%。本人の発注時指定によりDEV-03のレビュー付き実装Mediumと異なるGPT-6.3 Astra／Low試行。担当セッション方式で実装・VM試験・レビュー手配・push・両PRとMain統合許可。初回1・自力修正1、総枠7、以後DEV-03。
- 修正前は試験のみ追加したツリー c92102343f1b3d199c72e1d1e0343d0f49dbacb9 で開始残高を1.5から100に訂正しても旧整数エラーが1件残った（期待0、Windows VMのWeb試験終了1）。
- 開始残高と警告ラインの入力変更時に古いエラーを消す。小数の拒否、再確認、確定前の版維持、保存後の収支を維持する。合成データのみでWeb・対象・全体・merge_check・個別・単一HTMLと統合後再試験。原票保全後に専用資材を退避。通常バッジと本人試用は後確認。

- 候補 3810e8f4bf2140cc85f43f4a7c1301d0b0ca3223（1件、残6）。Windows VMでWeb、対象63件、全体1042件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・整形・launcher・ビルド・Edge単一HTML、差分検査が終了0。SSH復旧後に原票とアーカイブ16点を照合。
- 正式DEV-04は本人指定の codex exec -m gpt-6.3-astra、Medium、read-only、--ephemeral で終了0。必須0件・任意0件。レビュー時の共通版は適用版と同じ。
