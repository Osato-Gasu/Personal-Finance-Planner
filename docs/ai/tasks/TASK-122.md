---
schema: 1
id: TASK-122
title: "単発収支の削除対象に未保存の変更日ではなく保存済みの日付を表示する"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-122
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-122.md"]
verification: PENDING
runtime: PENDING_USER_TRIAL_LATER
ci: PENDING
next_action: "候補のVM試験と独立レビュー、統合後再試験"
shared:
---

# TASK-122｜単発収支の削除対象日

- 2026-12-14 PCN-HN2402。基準Main f40d3d28e1c8b82cf921eee0130462552e1d1634。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合、READYなし。TASK-119〜121は返済ファイル関連。今回は単発収支の日付を未保存で変えて削除に切り替えたとき、削除対象の表示と確認を保存済みの日付に揃える。変更に戻した時の入力、取消時の保存版、削除確定時の対象、既存の収支計算・繰り返し・取込を守る。独立レビュー要（削除前の対象表示、全差分・同一SHAの証拠、必須0）。共通直接適用 695ca726d07518c27cb5a9759599df3df69d489a AGENTS.md・RULES.md。2026-12-14 00:35 ユーザー決定Low試行、08:00 JST巡回のOrca確認でCodex週間残21%（10%以上）。DEV-03のレビュー付き実装Mediumとの差異は実装Astra Lowのみ。担当セッション方式、初回1・自力修正1、以後DEV-03。巡回指示で起票・実装・独立レビュー起動（delegate_task、GPT-6.3 Astra／Medium・読み取り専用）・両枝pushとPR・合格時両Main統合を許可。担当専用 Development/work/Personal-Finance-Planner/TASK-122 のcheckoutとevidence、共用Windows VM同相対パスで合成試験。統合後試験・証拠照合後に専用一時物を撤収。通常バッジ・本人試用はuser_trial。
- 基準に試験だけを加えたツリー 9c3b6aac647028e45fef339e1afe5832161ca6a5 で再現。Windows VMのEdgeで合成の2月28日の単発を3月1日に編集し、未保存で「単発を削除」に切替。対象表示に3月1日が1件残る（期待0、test:web 終了1）。確定処理は元のIDを削除し、確認文は元の日付を使っている。
- 初回候補は本票と同じコミット。削除時は保存済みの日付を示す説明を確認文と共有。変更に戻すと未保存の取引日と説明が戻り、確認を見送れば保存版不変、確定すれば対象行だけ消えることを確認。VMで対象と回帰、merge_check、Edge単一HTML・Web、独立レビュー必須0、統合後再試験。
