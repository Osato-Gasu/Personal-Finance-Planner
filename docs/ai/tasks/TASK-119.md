---
schema: 1
id: TASK-119
title: "貯金表の取込条件を変更したら変更前の確認内容を消す"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner: Codex
branch: work/TASK-119
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-119.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "Windows VM試験・独立レビュー"
shared:
---

# TASK-119｜貯金表の取込条件と確認表示

- 独立レビュー必須。保存確認の表示と採用条件の整合を影響範囲として候補全差分と証拠を確認する。
- 基準Main 37849ecc74b9ba4b7de7250caa18996aaf35890e、入口・PROJECT・BACKLOG・TASK・枝・PR照合、READY・ACTIVE・重複なし。共通直接適用 695ca726d07518c27cb5a9759599df3df69d489a の AGENTS.md・RULES.md。2026-12-14 00:35 ユーザー決定 Low試行（発注側05:07 JST確認、週間残26%）。DEV-03のレビュー付き実装Medium指定との差異は実装Astra Lowのみ。独立レビューはAstra Medium、読み取り専用・一時実行。
- 担当セッション方式。初回1、自力修正1、以後DEV-03。起票・実装・レビュー起動・作業枝と記録枝のpush・PR、合格時の両Main統合を運航指示で実施。ノートPC登録領域の専用作業木と証拠、共用Windows VMの専用領域を使用。実データ・配備は対象外。
- 取込確認を見送った後に計上日・適用月を変更したら、古い影響表示を消す。再確認と保存には現在の条件を使い、取消・金額計算・保存形式・既存の月別設定を保つ。合成画面で修正前再現、修正後は両入力の変更・未保存・再確認・保存を確認。対象・全体・個別・ビルド・Web・必須CI、独立レビュー必須0、統合後再試験。通常バッジ・本人試用はuser_trial。
- 初回候補は本票と同じコミット。VM競合のため修正前ツリー cae273ff383ff8af48e8ceca488d5550405773a2（基準版に試験と本票を追加）を保全し、実装を先行。取込画面だけで入力変更時に前回の確認文を消す。次は両版のVM試験、自力修正枠1未使用。
