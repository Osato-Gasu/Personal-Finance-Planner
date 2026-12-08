---
schema: 1
id: TASK-065
title: "移行保存に失敗しても検証済み旧保存を読めるようにする"
kind: fix
status: DRAFT
mode: strict
risk: high
owner:
branch: work/TASK-065
touches_paths: ["src/data/storage-repository.ts","src/app/app.ts","src/app/store.ts","tests/migration-repository.test.ts","tests/storage-repository.test.ts","Personal-Finance-Planner.html","docs/ai/tasks/TASK-065.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "設計レビュー待ち、実装GOなし"
shared:
---

# TASK-065｜移行保存に失敗しても検証済み旧保存を読めるようにする

報告 #7後半。[分割と共通条件](../drafts/confirmed-fixes-20261208.md)。

**独立実装レビュー：要。** 移行・書込失敗時のデータ保全。 正式な候補SHAと受入・回帰の証拠を照合する。別TASKの固定条件は変更しない。

## 範囲・合格条件

旧キーを直接返す正規対象のリポジトリ経路で、検証済みの変換結果と確定保存を分離する。適用できる保存ゲートを移行が勝手に迂回しない。確定していない結果は成功保存・現在の確定世代にせず、読み出せる内容と保存失敗を既存UIの相当する経路で明示。確定の有無が不明なら警告付きで書込みを止め、正本を確認しないまま再書込みしない。正常な保存・既存の明示保存動作は維持し、旧バイトは削除しない。読取・JSON破損・スキーマ不正、破損現行が優先される場合まで握りつぶさず、初期状態に化けさせない。
旧→現行の正常例、保存拒否・書込み前後の失敗を区別した試験、保存できないときも検証済み状態が読めること、旧／現行バイトと候補状態・成功時刻の不変を確認。通常のHTTP起動仕様の改訂は#8のみ。

## 共通の実施条件

- 基準：Project Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`。入口・PROJECT・BACKLOG・関連コードを照合。共通Main読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（AGENTS.md／RULES.md）。新規TASKはProjectの直接適用経路。開始・再開・引継ぎと所定の区切りの最新版照合、既存固定経路の維持、正式採番／作業枝／許可の再照合は運航が担当。既存ルールの改訂なし。担当・方式の途中変更はDEV-03の正規引継ぎで可能。単一書き手、証拠と既存枠を保全する。
- 検証：各受入と関連回帰は合成のみ。固定した候補のProject既定 merge_check（型・lint・format・全体試験・launcher鮮度・差分確認）、正規ビルドと生成単一HTMLを照合。同版の原票・起動経路・試験実行有無を記録。コード変更を入れるTASKはノートPC Windows標準Edgeの隔離プロファイルで既定のポータブル確認と対象の代表操作。バッジの登録済み自宅PC／ノートPCと3段階・管理PCをProject／DEV-05の通常条件で照合する。実機でだけ実証すべき事項は自動試験で代用しない。本人操作の要否もProjectに従い、実データや通常プロファイルでの検証は不要。
- 保存スキーマ、制度ルールの出典・適用期間、既存端数規則、データの分離と保全、外部通信なしの単一HTMLを維持。補助試験・配布物はこのTASKの変更に必要な分だけ。前提と違う実装・仕様が見つかれば影響部分だけ設計へ戻し、独立なTASKは続行。設計レビューは実装レビューではない。本人の実装GO、push／PR・統合等の許可は別。運航の手番であり、本記録は発注しない。
