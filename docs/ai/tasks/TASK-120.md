---
schema: 1
id: TASK-120
title: "比較用返済ファイルを選び直したら前の保存確認を消す"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-120
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-120.md"]
verification: PENDING
runtime: PENDING_USER_TRIAL_LATER
ci: PENDING
next_action: "候補のVM試験と独立レビュー、統合後再試験"
shared:
---

# TASK-120｜比較用返済ファイルの保存確認

- 2026-12-14 PCN-HN2402。基準8950c0381adf94ed799c8a19329ef9e80b8fa7e0。READYなし。TASK-118は非同期プレビュー、119は取込日・月。比較用ファイルの保存確認を見送って選択を変えた直後に旧確認文が消えることを確認する。無効ファイル・解除・再選択・再確認、未保存の版、既存の比較保存と取込を守る。担当セッション方式。初回1・自力修正1、以後DEV-03。独立レビュー要（保存前表示・選択整合、全差分と同一SHAの試験証拠、必須0）。巡回指示で起票・実装・レビュー起動・両枝push・PR・合格後の両Main統合を許可。共通直接適用 695ca726d07518c27cb5a9759599df3df69d489a AGENTS.md・RULES.md。2026-12-14 00:35 ユーザー決定Low試行、06:00巡回時Codex週間残25%（10%以上）。DEV-03のレビュー付き実装Mediumとの差異は実装Astra Lowのみ。独立担当はdelegate_taskのGPT-6.3 Astra／Medium・読み取り専用、書込禁止。担当専用 Development/work/Personal-Finance-Planner/TASK-120 のcheckout、evidenceとWindows VM同相対パスの合成試験用資材。統合後試験・証拠照合後に専用一時物のみ復旧可能に撤収。通常バッジ・本人試用はuser_trial。
- 入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。修正前ツリー cd24fb8ee8e2ca3bc7ea70dd4b61658d3972f6e9 は基準に回帰試験だけ追加。Windows VMのEdgeで合成の基準案の保存を見送り、比較案を選択。新しいプレビューの下に以前の保存確認が1件残った（期待0、test:web 終了1）。読み込み開始時に比較用の確認文だけ消す。保存形式・計算・非同期処理の採用条件は変更しない。
- 初回候補は本票と同じコミット。合格条件は選び直しと選択解除で旧確認文0件、再確認は最新の案、確定まで保存版不変。対象・回帰・merge_check・単一HTMLとWebをVMで確認し、独立レビュー後に統合して再試験する。
