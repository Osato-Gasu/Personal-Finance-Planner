---
schema: 1
id: TASK-121
title: "有効な比較用返済ファイルを読み込んだら旧選択エラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-121
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-121.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-121｜比較用ファイルの選択エラー

- 2026-12-14 PCN-HN2402。基準Main 7c8a138b05b4bb266c6cba64458d1dedff407f16。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合、READYなし。TASK-118はプレビュー、120は保存確認文。今回は無効な選択で「保存内容を確認」を押した際のエラーが、有効な比較用ファイルを読み込んだ後に残るか調べる。正常に読み込めたら古い選択エラーを消し、無効な選択の拒否、非同期競合、確認取消、比較保存・取込・未保存の版を維持。独立レビュー要（比較用選択と保存前表示の整合、全差分・同一SHAの試験証拠、必須0）。共通直接適用 695ca726d07518c27cb5a9759599df3df69d489a AGENTS.md・RULES.md。2026-12-14 00:35 ユーザー決定Low試行、発注側確認Codex週間残10%以上。DEV-03のレビュー付き実装Medium指定との差異は実装Astra Lowのみ。担当セッション方式、初回1・自力修正1、以後DEV-03。巡回指示で起票・実装・独立レビュー起動（delegate_task、GPT-6.3 Astra／Medium・読み取り専用）・両枝pushとPR・合格時両Main統合を許可。担当専用 Development/work/Personal-Finance-Planner/TASK-121 のcheckoutとevidence、共用Windows VM同相対パスで合成試験。統合後試験・証拠保全後に専用一時物を撤収。通常バッジ・本人試用はuser_trial。
- 基準版に試験のみ加えたツリー 407c1b403569a692346049e526d58bac61086636 をWindows VMのEdgeで確認。無効JSONで保存内容を確認し、有効な基準案へ変更後も「有効な返済ファイルを選択してください。」が1件残る（期待0、test:web 終了1）。初回候補は本票と同じコミット。現在のファイルの検証が成功した時だけ比較画面の旧エラーを消す。共通の確認処理から表示要素を返し、他画面の動作は保つ。
- 合格条件は無効時のエラー表示、有効なプレビュー後の旧エラー0件・保存版不変、旧読込の遅延失敗後も正しい表示、再確認・比較保存・取込の維持。VMで対象・回帰、merge_check、単一HTML・Webと統合後再試験、独立レビュー必須0を確認する。

## 完了記録（2026-12-14）

- 初回候補 103635c922dde640b5e7ea09b4b728a219643de8 を [PR #191](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/191) で Main 6c593e589505708162629f93ec4914d2a2fa243b に統合。双方のツリー 7d85cdd2b15a91ec88238e2c7c9f06c6740064c5 が一致。自力修正なし。試験・レビュー・統合前の共通規定読取版は上記適用版と同じ。
- 共用VMで先行利用の終了を確認。完了済み試験資材とキャッシュをホストへ退避し、7993ファイルのハッシュを照合。整理直前651218944バイト、直後1168785408バイト。試験記録と未統合の候補は保持。
- 候補と統合後の両方でWindows VMの転送ハッシュを照合。対象63件、全体1042件、個別77／68／86／28件、型・lint・整形・単一HTML照合、ビルド・Edge単一HTML・Web、git diff --check は終了0。無効な選択は拒否され、有効な案の読込後に旧エラー0件、保存版不変。遅延した読込、取消、再選択、比較保存、取込も合格。GitHub Actionsは未依頼。
- delegate_taskで独立したGPT-6.3 Astra／Mediumが全3ファイルの差分と候補SHAの試験証拠を読み取り専用で照合。書込みなし、必須0件、任意0件。統合後再試験の証拠保全と照合後にVM専用資材9点を復旧可能に退避、ログ12点を保持。
- 証拠SHA-256。red.log 25036260EE3EFBE76CDDC60014C5296D95FA7669966E52A74AA0C1C796EDF80D、green.log 16CFEE2F677547484847AD3E1E33C00F8DAEF32FECA7524933A89D7D1D479CEE、review.txt FCDD6B925773AAE965762447A3D3116D43F07F6A320CBF44B8B328FD0B244466、post.log 67B2E0DA773B23E51812E73E154FD9BF05DC01DCCAD147FE6C34F86859645055。
