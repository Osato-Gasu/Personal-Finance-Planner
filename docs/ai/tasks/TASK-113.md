---
schema: 1
id: TASK-113
title: "月末実績・予算・給与・返済計画を貯金表につなぐ"
kind: feature
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-113
touches_paths: ["src/modules/overview/repayment-view.ts","docs/ai/PRODUCT_IDENTITIES.yml","src/app/web/savings-view.ts","src/app/web/savings-edit.ts","src/app/web/savings.css","docs/product/**","src/modules/**","src/domain/**","src/data/**","tests/**","tools/**","Personal-Finance-Planner.html","docs/ai/tasks/TASK-113.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "合成データで月末残高参照・明示取込と差分を検証"
shared:
---

# TASK-113｜月末実績・予算・給与・返済計画を貯金表につなぐ

- 固定設計・許可・運用・端末と試験枠：[共通設計](../design/savings-and-web-20261213.md)。設計基点 `224dc6f27ee73492a2b8e093eee416fa81d2c8f0`、共通読取・適用版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60`。依存：[TASK-112](TASK-112.md) の統合成果。本記録は実装着手・発注ではない。
- 対象メンバーの最新確定月・有効な訂正版の現預金を基準年月・対象付きで参照。手動基準を優先でき、確定前・欠落を0扱いしない。既存源からの読み取りは純粋、開始残高の基準以前は二重計上しない。予算・給与・返済は取込操作のみで採用、変更は差分バッジで示す。対象月の明示で新リビジョン。返済の一括再生成は対応する取込行だけ入れ替え、手入力や月別上書きは残す。旧モジュール、既存月別積立・返済シミュレーションは変更しない。
- 合成で確定／未確定／欠損・他メンバー・訂正前後と手動値、差分が出ても反映前不変、指定月以降の反映、同一の返済同期2回で重複なし、変更された返済の置換と手入力等の保持、元モジュールに書込みなし。採用元・採用版／値・適用月を保存して再読込／別端末でも同じ差分・再生成を得る。製品要件では貯金表への採用だけを明示操作とし、既存モジュールの即時参照は維持する。12月〜5月の合成全行で連携後を確認し、本人の原表での同じ照合は承認済みuser_trialに分ける。独立実装レビュー：要（源の正本、採用境界、金額と二重計上）。

## 着手追補

- 運航GO。Main 020e944caf71fb2eb91f2afdf08cfe403ab2fef7 の入口・PROJECT・BACKLOG・依存112のDONE・作業枝と稼働を照合。適用版は固定、最新読取は共通 695ca726d07518c27cb5a9759599df3df69d489a の AGENTS.md、RULES.md。
- 追加許可により製品要件のハッシュ同期に限り照合表を、確定実績の自動参照・明示取込・差分バッジに限り同期版の savings-view.ts、savings-edit.ts、savings.css を対象に追加。合成のみ。VM試験、指定独立レビュー、push・必須CI・合格後の統合とDONE記録を担当。実機・原表・本人試用は後確認。
- 返済計画は一時試算で保存元なし。運航の追加承認により既存画面の選択案から本人操作で月別支払額をファイル出力する例外を追加。計算式は不変。比較用と採用済みの支払予定は貯金表側のみで保持し、反映を別操作にする。
- VM準備時にWindowsゲストの展開が容量不足で失敗。専用資材のみ撤収し、Linux VMに切替。署名確認したNode 24.24.0、Chromium 158、合成データのみ。返済画面はVM内の合成HTTP入口で基準案と比較案の月別出力を確認。Windows固有の起動と単一HTML試験は必須CIで確認する。ホストでの代替試験なし。
- 初回候補 ddde9a8859415337ff1fa2c6898f36e4a0b2b590 はVM対象79件・全体1038件・画面試験合格。独立レビュー必須2件につき未push。自力修正で取込行の手動編集を保護される月別設定に限定し、採用履歴・差分を適用期間別に管理。任意2件も比較解除と出力形式の案内で対応。
