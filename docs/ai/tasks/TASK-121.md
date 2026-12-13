---
schema: 1
id: TASK-121
title: "有効な比較用返済ファイルを読み込んだら旧選択エラーを消す"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-121
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-121.md"]
verification: PENDING
runtime: PENDING_USER_TRIAL_LATER
ci: PENDING
next_action: "候補のVM試験と独立レビュー、統合後再試験"
shared:
---

# TASK-121｜比較用ファイルの選択エラー

- 2026-12-14 PCN-HN2402。基準Main 7c8a138b05b4bb266c6cba64458d1dedff407f16。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合、READYなし。TASK-118はプレビュー、120は保存確認文。今回は無効な選択で「保存内容を確認」を押した際のエラーが、有効な比較用ファイルを読み込んだ後に残るか調べる。正常に読み込めたら古い選択エラーを消し、無効な選択の拒否、非同期競合、確認取消、比較保存・取込・未保存の版を維持。独立レビュー要（比較用選択と保存前表示の整合、全差分・同一SHAの試験証拠、必須0）。共通直接適用 695ca726d07518c27cb5a9759599df3df69d489a AGENTS.md・RULES.md。2026-12-14 00:35 ユーザー決定Low試行、発注側確認Codex週間残10%以上。DEV-03のレビュー付き実装Medium指定との差異は実装Astra Lowのみ。担当セッション方式、初回1・自力修正1、以後DEV-03。巡回指示で起票・実装・独立レビュー起動（delegate_task、GPT-6.3 Astra／Medium・読み取り専用）・両枝pushとPR・合格時両Main統合を許可。担当専用 Development/work/Personal-Finance-Planner/TASK-121 のcheckoutとevidence、共用Windows VM同相対パスで合成試験。統合後試験・証拠保全後に専用一時物を撤収。通常バッジ・本人試用はuser_trial。
- 基準版に試験のみ加えたツリー 407c1b403569a692346049e526d58bac61086636 をWindows VMのEdgeで確認。無効JSONで保存内容を確認し、有効な基準案へ変更後も「有効な返済ファイルを選択してください。」が1件残る（期待0、test:web 終了1）。初回候補は本票と同じコミット。現在のファイルの検証が成功した時だけ比較画面の旧エラーを消す。共通の確認処理から表示要素を返し、他画面の動作は保つ。
- 合格条件は無効時のエラー表示、有効なプレビュー後の旧エラー0件・保存版不変、旧読込の遅延失敗後も正しい表示、再確認・比較保存・取込の維持。VMで対象・回帰、merge_check、単一HTML・Webと統合後再試験、独立レビュー必須0を確認する。
