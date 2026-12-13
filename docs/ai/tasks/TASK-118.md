---
schema: 1
id: TASK-118
title: "返済ファイル選び直し後のプレビューを古い読込エラーから守る"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner: Codex
branch: work/TASK-118
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-118.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "VM回帰試験・独立レビュー"
shared:
---

# TASK-118｜比較用返済ファイルの選び直し

- 独立レビュー必須。返済案の選択と保存対象の整合を試験済み差分と証拠で確認。
- 基準 820414f1dfb893dbf39e735762a4e796be48bffd。共通直接適用 695ca726d07518c27cb5a9759599df3df69d489a AGENTS.md・RULES.md。2026-12-14 00:35 ユーザー決定 Low試行（週間残29%）。DEV-03のレビュー付き実装Mediumから本件はAstra Lowに変更。独立レビューAstra Medium維持。
- 担当セッション方式、初回1、自力修正1、以後DEV-03。起票・実装・レビュー起動・作業枝と記録枝のpush・PR・合格時のMain統合許可。専用作業木と証拠を登録領域に分離。合成データのみ。VMで旧選択の失敗が新しい表示を上書きすることを確認し、最新選択の成功・失敗・保存、全体試験、ビルド、必須CI、統合後再試験。計算・形式・保存処理は維持。
- READY・ACTIVE・開いているPRなし。基準版の実際のonchangeを抽出した合成試験で、有効な新案7円の表示後に旧ファイルの不正JSONが解決するとエラーに戻ることを再現（終了1、検証関数は代替）。旧選択の完了は成功・失敗とも無視し、現在の選択の検証は保つ。
- 初回候補（本票と同じコミット）担当Astra Low。抽出した合成試験は修正後終了0。VMのシリアル接続がログイン待ちでタイムアウト。VM試験・ビルド・独立レビューは未判定。次は同一候補のVM試験。自力修正枠1未使用。
- 初回候補 29f034e4470b02504591f7db8f7658f9abebb452 はVM復旧後、修正前の画面再現終了1、修正後は対象63件・全体1042件・Web・ビルド合格、独立レビュー必須0。CI 49152322403 は本票の verification と ci の規定外値で終了1。2026-12-14 04:30 JST の指示でこの2項目を後続版の試験前・CI依頼前の規定値に訂正。製品・試験差分なし。担当・適用版・修正枠は維持し、後続版で再試験、再レビュー、CIを行う。
