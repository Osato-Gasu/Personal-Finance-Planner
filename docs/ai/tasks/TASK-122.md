---
schema: 1
id: TASK-122
title: "単発収支の削除対象に未保存の変更日ではなく保存済みの日付を表示する"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-122
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-122.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-122｜単発収支の削除対象日

- 2026-12-14 PCN-HN2402。基準Main f40d3d28e1c8b82cf921eee0130462552e1d1634。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合、READYなし。TASK-119〜121は返済ファイル関連。今回は単発収支の日付を未保存で変えて削除に切り替えたとき、削除対象の表示と確認を保存済みの日付に揃える。変更に戻した時の入力、取消時の保存版、削除確定時の対象、既存の収支計算・繰り返し・取込を守る。独立レビュー要（削除前の対象表示、全差分・同一SHAの証拠、必須0）。共通直接適用 695ca726d07518c27cb5a9759599df3df69d489a AGENTS.md・RULES.md。2026-12-14 00:35 ユーザー決定Low試行、08:00 JST巡回のOrca確認でCodex週間残21%（10%以上）。DEV-03のレビュー付き実装Mediumとの差異は実装Astra Lowのみ。担当セッション方式、初回1・自力修正1、以後DEV-03。巡回指示で起票・実装・独立レビュー起動（delegate_task、GPT-6.3 Astra／Medium・読み取り専用）・両枝pushとPR・合格時両Main統合を許可。担当専用 Development/work/Personal-Finance-Planner/TASK-122 のcheckoutとevidence、共用Windows VM同相対パスで合成試験。統合後試験・証拠照合後に専用一時物を撤収。通常バッジ・本人試用はuser_trial。
- 基準に試験だけを加えたツリー 9c3b6aac647028e45fef339e1afe5832161ca6a5 で再現。Windows VMのEdgeで合成の2月28日の単発を3月1日に編集し、未保存で「単発を削除」に切替。対象表示に3月1日が1件残る（期待0、test:web 終了1）。確定処理は元のIDを削除し、確認文は元の日付を使っている。
- 初回候補は本票と同じコミット。削除時は保存済みの日付を示す説明を確認文と共有。変更に戻すと未保存の取引日と説明が戻り、確認を見送れば保存版不変、確定すれば対象行だけ消えることを確認。VMで対象と回帰、merge_check、Edge単一HTML・Web、独立レビュー必須0、統合後再試験。

## 完了記録（2026-12-14）

- 初回候補 db8ed8208dd4fe0a237a63e6359af7880d307b25 を [PR #193](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/193) で Main 08691c86f3a96409d31e3cea33ef8004d3f38bb7 に統合。ツリー e06d0cb11bf5890255b73b0496c57ea4c8588cca 一致。自力修正なし。統合後試験と記録統合前の最新読取は ab69cf3a010f2a056ea51a433b7cd4bd47618471 の AGENTS.md・RULES.md。バッジ変更は新規TASKからのため本票の適用版と固定条件を維持。
- 共用VMの初回準備は空き不足で依存展開が終了21。試験前の環境障害として保全。完了済みTASK-121の退避試験資材7045ファイルをホストに移し全ハッシュ一致を確認、空き120999936→374513664バイト。VMの停止・再起動なし。
- 候補・統合後ともWindows VMで転送ハッシュを照合。対象63件、全体1042件、個別77／68／86／28件、型・lint・整形・単一HTML照合、ビルド・Edge単一HTML・Web、git diff --check は終了0。削除前表示・確認文は2月28日、変更に戻すと3月1日。確認見送りで版不変、確定後の行消去と再読込後の収支を確認。GitHub Actionsは未依頼。
- 独立担当がdelegate_task（GPT-6.3 Astra／Medium、読み取り専用、書込みなし）で全3ファイルと候補SHAの試験証拠を照合。必須0、任意0。統合後試験の証拠保全後、VM専用資材9点を復旧可能に退避、ログ12点保持。
- 証拠SHA-256。red.log 45EF0A53B5B735FD05A76BC5EFFCA84BFC102B1B4FDCE82222BBE6E66A0DC7D6、green.log D0FC3FAC65D8A805BE2D61F6F9C23D25AE48C3734C26B46FA99E177BC04A82A8、review.txt 34ABAB853B133ABBC06F18E9FB62030EA48E2A94C24CB0C4C2AD8C168897C09F、post.log C6F6D485FD6793F6F9A956C207E3006D0FCD01F7B009C33B600399E09B579983。
