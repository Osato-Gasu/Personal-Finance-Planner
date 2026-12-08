---
schema: 1
id: TASK-066
title: "標準JSONを保存・書き出し・復元で同じ容量境界にする"
kind: fix
status: READY
mode: strict
risk: high
owner:
branch: work/TASK-066
touches_paths: ["src/data/storage-repository.ts","src/data/portable-storage.ts","src/modules/settings/settings-view.ts","tests/storage-repository.test.ts","tests/backup.test.ts","tests/portable-storage.test.ts","Personal-Finance-Planner.html","docs/ai/tasks/TASK-066.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "設計確定。運航が着手条件と本人の実装GOを照合（未着手）"
shared:
---

# TASK-066｜標準JSONを保存・書き出し・復元で同じ容量境界にする

報告 #18。[分割と共通条件](../drafts/confirmed-fixes-20261208.md)。

**独立実装レビュー：要。** 保存・書出し・復元の互換性とデータ保全。 正式な候補SHAと受入・回帰の証拠を照合する。別TASKの固定条件は変更しない。

## 範囲・合格条件

標準AppState JSONの実際に出力するUTF-8バイトを既存の復元上限1,000,000に揃える。月末実績の有無で容量だけが変わらないよう、通常保存・標準エクスポート・明示復元で同じ契約を使う。境界ちょうどを許容、超過は成功として書込み・ダウンロード履歴・プレビュー確定を行わず理由を出す。対象は容量であり、月末実績を特定経路で復元できない既存の安全条件と、別形式の完全アーカイブの上限・契約は変更しない。
月末項目なし／空／あり、ASCII・多バイト、整形済み出力の上限直前／同値／超過を対照。許可される同一条件で書出し→読込み→復元が同値、失敗・取消は保存0。既存の上限超過データは読取・既存の正規退避を壊さず、標準形式では復元できないことを明示。復元不可のファイルを通常の成功バックアップにしない。保存を経由する全経路を照合し、既存完全アーカイブ経路に容量制約を誤適用しない。

## 共通の実施条件

- 基準：Project Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`。入口・PROJECT・BACKLOG・関連コードを照合。共通Main読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（AGENTS.md／RULES.md）。新規TASKはProjectの直接適用経路。開始・再開・引継ぎと所定の区切りの最新版照合、既存固定経路の維持、正式採番／作業枝／許可の再照合は運航が担当。既存ルールの改訂なし。担当・方式の途中変更はDEV-03の正規引継ぎで可能。単一書き手、証拠と既存枠を保全する。
- 検証：各受入と関連回帰は合成のみ。固定した候補のProject既定 merge_check（型・lint・format・全体試験・launcher鮮度・差分確認）、正規ビルドと生成単一HTMLを照合。同版の原票・起動経路・試験実行有無を記録。コード変更を入れるTASKはノートPC Windows標準Edgeの隔離プロファイルで既定のポータブル確認と対象の代表操作。バッジの登録済み自宅PC／ノートPCと3段階・管理PCをProject／DEV-05の通常条件で照合する。実機でだけ実証すべき事項は自動試験で代用しない。本人操作の要否もProjectに従い、実データや通常プロファイルでの検証は不要。
- 保存スキーマ、制度ルールの出典・適用期間、既存端数規則、データの分離と保全、外部通信なしの単一HTMLを維持。補助試験・配布物はこのTASKの変更に必要な分だけ。前提と違う実装・仕様が見つかれば影響部分だけ設計へ戻し、独立なTASKは続行。設計レビューは実装レビューではない。本人の実装GO、push／PR・統合等の許可は別。運航の手番であり、本記録は発注しない。
