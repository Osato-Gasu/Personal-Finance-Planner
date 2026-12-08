---
schema: 1
id: TASK-069
title: "家計按分の整数円境界を正確にする"
kind: fix
status: READY
mode: strict
risk: high
owner:
branch: work/TASK-069
touches_paths: ["src/domain/checked-arithmetic.ts","src/domain/budget.ts","tests/budget-domain.test.ts","tests/budget-store.test.ts","Personal-Finance-Planner.html","docs/ai/tasks/TASK-069.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "設計確定。運航が着手条件と本人の実装GOを照合（未着手）"
shared:
---

# TASK-069｜家計按分の整数円境界を正確にする

報告 #16。[分割と共通条件](../drafts/confirmed-fixes-20261208.md)。

**独立実装レビュー：要。** 端数・極端値での金額の正確性。 正式な候補SHAと受入・回帰の証拠を照合する。別TASKの固定条件は変更しない。

## 範囲・合格条件

金額×basis pointsを最終の既定の円丸めまで正確に評価し、本人額は既定の半端処理、相手額は残差、2人合計は表示上の世帯／各費目集計に一致。安全整数の上限近くの1円差は独立した有理数期待値で検査（例：最大安全整数円×227bpで本人の四捨五入は204463423082620円）。scope/割合の優先、多件集計、日週年周期の月次換算で元来小数となる値は早期丸めしない。その既存換算定義と円確定の層は維持。0／100％、0.5円境界前後、上限・上限外、カテゴリと世帯、通常額と月換算を確認。範囲外を0円・クランプにせず、保存スキーマや按分の業務ルールは変えない。

## 共通の実施条件

- 基準：Project Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`。入口・PROJECT・BACKLOG・関連コードを照合。共通Main読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（AGENTS.md／RULES.md）。新規TASKはProjectの直接適用経路。開始・再開・引継ぎと所定の区切りの最新版照合、既存固定経路の維持、正式採番／作業枝／許可の再照合は運航が担当。既存ルールの改訂なし。担当・方式の途中変更はDEV-03の正規引継ぎで可能。単一書き手、証拠と既存枠を保全する。
- 検証：各受入と関連回帰は合成のみ。固定した候補のProject既定 merge_check（型・lint・format・全体試験・launcher鮮度・差分確認）、正規ビルドと生成単一HTMLを照合。同版の原票・起動経路・試験実行有無を記録。コード変更を入れるTASKはノートPC Windows標準Edgeの隔離プロファイルで既定のポータブル確認と対象の代表操作。バッジの登録済み自宅PC／ノートPCと3段階・管理PCをProject／DEV-05の通常条件で照合する。実機でだけ実証すべき事項は自動試験で代用しない。本人操作の要否もProjectに従い、実データや通常プロファイルでの検証は不要。
- 保存スキーマ、制度ルールの出典・適用期間、既存端数規則、データの分離と保全、外部通信なしの単一HTMLを維持。補助試験・配布物はこのTASKの変更に必要な分だけ。前提と違う実装・仕様が見つかれば影響部分だけ設計へ戻し、独立なTASKは続行。設計レビューは実装レビューではない。本人の実装GO、push／PR・統合等の許可は別。運航の手番であり、本記録は発注しない。
