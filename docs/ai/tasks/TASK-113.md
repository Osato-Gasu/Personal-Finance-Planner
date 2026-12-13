---
schema: 1
id: TASK-113
title: "月末実績・予算・給与・返済計画を貯金表につなぐ"
kind: feature
status: READY
mode: strict
risk: high
owner:
branch: work/TASK-113
touches_paths: ["docs/product/**","src/modules/**","src/domain/**","src/data/**","tests/**","tools/**","Personal-Finance-Planner.html","docs/ai/tasks/TASK-113.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "TASK-112 の統合後に運航が着手GOを確認"
shared:
---

# TASK-113｜月末実績・予算・給与・返済計画を貯金表につなぐ

- 固定設計・許可・運用・端末と試験枠：[共通設計](../design/savings-and-web-20261213.md)。設計基点 `224dc6f27ee73492a2b8e093eee416fa81d2c8f0`、共通読取・適用版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60`。依存：[TASK-112](TASK-112.md) の統合成果。本記録は実装着手・発注ではない。
- 対象メンバーの最新確定月・有効な訂正版の現預金を基準年月・対象付きで参照。手動基準を優先でき、確定前・欠落を0扱いしない。既存源からの読み取りは純粋、開始残高の基準以前は二重計上しない。予算・給与・返済は取込操作のみで採用、変更は差分バッジで示す。対象月の明示で新リビジョン。返済の一括再生成は対応する取込行だけ入れ替え、手入力や月別上書きは残す。旧モジュール、既存月別積立・返済シミュレーションは変更しない。
- 合成で確定／未確定／欠損・他メンバー・訂正前後と手動値、差分が出ても反映前不変、指定月以降の反映、同一の返済同期2回で重複なし、変更された返済の置換と手入力等の保持、元モジュールに書込みなし。採用元・採用版／値・適用月を保存して再読込／別端末でも同じ差分・再生成を得る。製品要件では貯金表への採用だけを明示操作とし、既存モジュールの即時参照は維持する。12月〜5月の合成全行で連携後を確認し、本人の原表での同じ照合は承認済みuser_trialに分ける。独立実装レビュー：要（源の正本、採用境界、金額と二重計上）。
