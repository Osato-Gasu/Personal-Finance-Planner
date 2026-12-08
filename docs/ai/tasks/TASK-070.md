---
schema: 1
id: TASK-070
title: "旧形式の入力検証と読込処理を安定させる"
kind: fix
status: READY
mode: strict
risk: high
owner:
branch: work/TASK-070
touches_paths: ["src/domain/state.ts","src/domain/migration.ts","src/data/storage-repository.ts","tests/migration-repository.test.ts","tests/storage-repository.test.ts","Personal-Finance-Planner.html","docs/ai/tasks/TASK-070.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "設計確定。運航が着手条件と本人の実装GOを照合（未着手）"
shared:
---

# TASK-070｜旧形式の入力検証と読込処理を安定させる

報告 #19・#21。[分割と共通条件](../drafts/confirmed-fixes-20261208.md)。

**独立実装レビュー：要。** 移行互換性・JSON検証・データ保全。 正式な候補SHAと受入・回帰の証拠を照合する。別TASKの固定条件は変更しない。

## 範囲・合格条件

#19：旧スキーマの既に独立して解析済みの値に掛かる不要なコピーだけ除く。旧v1–v9・現行v10の検査と正規化、未知項目・欠損の扱い、既存移行結果／再移行・入力非変更／参照独立性を維持し、レビューで除いた全体コピーを示す。実時間の数値目標は置かない。
#21：外部JSONの構造検証を安全に終了させ、既存の禁止キー・検証順・復元取消時の書込0を維持。移行フックの前後の両方を確認し、処理不能な入力を一貫した検証エラーにする。受理する全世代の実スキーマを誤拒否しない。無効時に既存保存・対象外データを変更しない。合成の境界検査だけを実施し、運航の生入力・配布済み実データは記録しない。#7/#18と共有する保存リポジトリの取り込みを直列化する。

## 共通の実施条件

- 基準：Project Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`。入口・PROJECT・BACKLOG・関連コードを照合。共通Main読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（AGENTS.md／RULES.md）。新規TASKはProjectの直接適用経路。開始・再開・引継ぎと所定の区切りの最新版照合、既存固定経路の維持、正式採番／作業枝／許可の再照合は運航が担当。既存ルールの改訂なし。担当・方式の途中変更はDEV-03の正規引継ぎで可能。単一書き手、証拠と既存枠を保全する。
- 検証：各受入と関連回帰は合成のみ。固定した候補のProject既定 merge_check（型・lint・format・全体試験・launcher鮮度・差分確認）、正規ビルドと生成単一HTMLを照合。同版の原票・起動経路・試験実行有無を記録。コード変更を入れるTASKはノートPC Windows標準Edgeの隔離プロファイルで既定のポータブル確認と対象の代表操作。バッジの登録済み自宅PC／ノートPCと3段階・管理PCをProject／DEV-05の通常条件で照合する。実機でだけ実証すべき事項は自動試験で代用しない。本人操作の要否もProjectに従い、実データや通常プロファイルでの検証は不要。
- 保存スキーマ、制度ルールの出典・適用期間、既存端数規則、データの分離と保全、外部通信なしの単一HTMLを維持。補助試験・配布物はこのTASKの変更に必要な分だけ。前提と違う実装・仕様が見つかれば影響部分だけ設計へ戻し、独立なTASKは続行。設計レビューは実装レビューではない。本人の実装GO、push／PR・統合等の許可は別。運航の手番であり、本記録は発注しない。
