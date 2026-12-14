---
schema: 1
id: TASK-127
title: "繰り返し収支で不正な内訳行を削除したら古い入力エラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-127
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-127.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-127｜繰り返し収支の内訳削除と入力エラー

- 独立レビュー要。本人指定と回帰防止のため、別担当が全差分と同一候補SHAのWindows VM原票を確認し、必須指摘0件とする。基準Main bf8022ebbe7612aa6daf331a4b1db88007d72868。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合済み。READYなし。TASK-123の保存確認文、124・125の操作や入力方式の切替、126の開始残高と異なり、内訳行を削除した後の検証エラーが対象。
- 共通直接適用・着手時の最新読取版 ab69cf3a010f2a056ea51a433b7cd4bd47618471 の AGENTS.md・RULES.md。進行役が2026-12-14 23:33:19 JSTにOrca週間残93%を確認。本人許可の担当セッション方式でGPT-6.3 Astra／Mediumが実装と試験を担当。初回1・自力修正1、以後DEV-03。進行役が独立レビュー手配・作業枝push・両PR・Main統合を担当。
- 20円と2.5円の内訳で保存確認し、整数エラーを確認後に2.5円の行を削除する。古いエラーが消え、残った20円で再確認できること、確認を見送るまで保存版が変わらず、10円を追加して30円で保存できることを確認する。金額計算・保存形式は維持する。
- 登録ノートPCの専用checkout・evidenceと共用Windows VMの専用領域で合成データのみ使用。ループバックWebのHTTP 200と試験認証後の貯金表、対象・全体、merge_check、Edge単一HTML、統合後再試験を確認する。通常バッジ同期・本人試用は後確認。統合後確認と証拠保全後に専用一時物を撤収する。
- 試験前の最新読取は適用版と同一。基準に回帰検査だけを加えたツリー 8a01c9ad0c4e87c96a6cc8d432347958da8c7bbc のWindows VMで、削除後に内訳合計20円へ戻っても整数エラーが1件残った（期待0、test:web 終了1）。
- 初回候補は本票と同じコミット。内訳行の追加・削除で確認文を更新する際に前回の検証表示も消し、保存確認時に再検証する。実装担当がVM検証後、進行役が独立レビューへ渡す。残り6枠。

- 候補 aeaa28e6aad3733c136b55209125ccc0ac9b8dde（1件、残6）。Windows VMでWeb 3形態、対象63件、全体1042件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・整形・launcher・ビルド・Edge単一HTML 6経路、差分検査が終了0。SSH復旧後に原票とアーカイブ16点を照合。
- 正式DEV-04は本人指定の codex exec -m gpt-6.3-astra、Medium、read-only、--ephemeral で終了0。必須0件・任意0件。レビュー時の共通版は適用版と同じ。
- [PR #203](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/203) の枝先 6438cb0894080441a8bcc5d90ab03f8eda0be3f8 は判定記録だけの更新。[Governance CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49325388452) 成功。VM全13工程を再実行し終了0。同じ指定の独立DEV-04再確認は終了0、必須0件・任意0件。全490ファイル一致。
- Main cddb09b0aad8ec1f7c36eb8b10627f79945e8aea は枝先と同一ツリー。統合後もWindows VMでWeb・対象63件・全体1042件・個別77／68／86／28件・型・lint・整形・launcher・ビルド・Edge単一HTML 6経路の全13工程が終了0。共通最新読取は統合・再試験・完了記録とも適用版と同一。
- SSH接続回復後に統合前後の原票26点とアーカイブ2点のSHA-256を照合。専用領域はログ40点を含め復旧可能に退避。統合後アーカイブSHA-256 9E34C64B0577C79DA6CF2C1A8F59048B147DA73D98CCB79ECA16383192B95873。通常バッジと本人試用は後確認。
