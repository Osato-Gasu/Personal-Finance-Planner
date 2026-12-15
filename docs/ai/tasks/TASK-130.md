---
schema: 1
id: TASK-130
title: "繰り返し収支の毎月の日を訂正したら古い整数エラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-130
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-130.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-130｜繰り返し収支の日付訂正とエラー表示

- 独立レビュー要。本人指定と回帰防止のため全差分・候補SHAとVM原票を別担当が照合、必須0件で合格。基準Main bbfea2a0296cddb6f2c4374e1eb05665303b9513。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合済み。READYなし。TASK-124は停止切替、129は計算条件。本件は繰り返し収支の設定のまま毎月の日を訂正する操作。
- 共通直接適用・開始と試験前の最新読取版 ab69cf3a010f2a056ea51a433b7cd4bd47618471 の AGENTS.md・RULES.md。2026-12-15 08:07:02 JST Orca週間残70%。本人の発注時指定によりDEV-03のレビュー付き実装Mediumと異なるGPT-6.3 Astra／Low試行。担当セッション方式で実装・VM試験・レビュー手配・push・両PRとMain統合許可。初回1・自力修正1、総枠7、以後DEV-03。
- 修正前は試験のみ追加したツリー cdb3c0ff1bd446d5ec0e1aca653d7504b72ecfc5 で毎月の日を2.5から15に訂正しても旧整数エラーが1件残った（期待0、Windows VMのWeb試験終了1）。
- 毎月の日の入力変更時に古いエラーを消す。小数と空欄の拒否、再確認、見送り時の版維持、停止操作を維持する。合成データのみでWeb・対象・全体・merge_check・個別・単一HTMLと統合後再試験。原票保全後に専用資材を退避。通常バッジと本人試用は後確認。

- 候補 725ade78c1093e9dc03f9c7d42afe3c6083ff2c8（1件、残6）。Windows VMでWeb、対象63件、全体1042件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・整形・launcher・ビルド・Edge単一HTML、差分検査が終了0。SSH復旧後に原票とアーカイブ16点を照合。
- 正式DEV-04は本人指定の codex exec -m gpt-6.3-astra、Medium、read-only、--ephemeral で終了0。必須0件・任意0件。レビュー時の共通版は適用版と同じ。
- [PR #209](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/209) の枝先 f58b58c6715ce2fd37b977b4cdac761f15245e15 は判定記録だけの更新。[Governance CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49423121435) 成功。VM全13工程を再実行し終了0。同じ指定の独立DEV-04再確認は終了0、必須0件・任意0件。
- Main 8182fa573c6ddba73bcf8f23c31f0bb16a58c8b1 は枝先と同一ツリー。統合後もWindows VMでWeb・対象63件・全体1042件・個別77／68／86／28件・型・lint・整形・launcher・ビルド・Edge単一HTMLの全13工程が終了0。共通最新読取は統合・再試験・完了記録とも適用版と同一。
- 完了済みTASK-129の依存資材を二重照合してホストに退避し、保全済みの依存アーカイブ重複分を整理。空き173953024→508563456バイト。SSH接続回復後に統合前後の原票26点とアーカイブ2点のSHA-256を照合。専用領域はログ40点を含め復旧可能に退避。統合後アーカイブSHA-256 189434DEADFA06FA9BDA913E5F4AEEBADB53638D58375B4EA2BA6387DCF6310C。通常バッジと本人試用は後確認。
