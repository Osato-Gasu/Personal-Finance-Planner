---
schema: 1
id: TASK-063
title: "HTTP旧保存の初回起動を検証・是正する"
kind: fix
status: DRAFT
mode: strict
risk: high
owner:
branch: work/TASK-063
touches_paths: ["src/app/app.ts","src/data/month-end-storage.ts","tests/month-end.test.ts","tests/migration-repository.test.ts","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-063.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "運航原票・実行版と実HTTP入口を合成領域で照合。原因未確認の間は製品修正しない。"
shared:
---

# TASK-063｜HTTP旧保存の初回起動を検証・是正する

報告 #8。[分割と共通条件](../drafts/confirmed-fixes-20261208.md)。

**独立実装レビュー：要。** 起動・データ移行。実装へ進む場合のみ、実入口と保存境界に限定して確認。 正式な候補SHAと受入・回帰の証拠を照合する。別TASKの固定条件は変更しない。

## 範囲・合格条件

運航報告は「HTTP初回起動時に移行saveが排他外で失敗」。一方、現行 `app.ts:118,247–256` の実配線では `MonthEndStorage.getItem` が旧値を現行キーから読ませる（`month-end-storage.ts:151–157,202–205`）。その場合 `StorageRepository.load():71–74` はメモリ内移行のみ。raw旧キーのsave分岐を直接呼んだ単体試験はHTTPの反証・立証にならない。実利用者の残存・件数は不明。調査のために実ストレージ・利用者調査・テレメトリを行わず、既存互換性は残す。
1. 運航の原票で実行版／配布物ハッシュ、入口、初期状態、エラーの出所を照合し、実アプリHTTP経路の合成v9と代表旧版を、現行キーなしの使い捨て領域で確認。現行有効v10優先、破損v10は旧版へ自動降格しない。初回読取、正規初回保存・再起動、旧バイト、ゲート通過と世代を観測。原票を照合できない場合はバグ修正は開始しない。
2. 旧版の配布物だけの問題なら現行コードを変更せず版と影響範囲を記録。現行で確認できなければ未確認のまま（回帰試験は提案可）。実入口で確認できた場合のみ同じTASKに正確な経路・原因・変更箇所を明記し、別途設計レビューとGOを得て修正。起動読取りは更新なしで成功し、書込が必要な場合だけ既存ゲート・世代、正常確定後の成功表示に従う。旧データ削除・初期化・無条件再試行なし。#7後半の例外をこの再現へ流用しない。

## 共通の実施条件

- 基準：Project Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`。入口・PROJECT・BACKLOG・関連コードを照合。共通Main読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（AGENTS.md／RULES.md）。新規TASKはProjectの直接適用経路。開始・再開・引継ぎと所定の区切りの最新版照合、既存固定経路の維持、正式採番／作業枝／許可の再照合は運航が担当。既存ルールの改訂なし。担当・方式の途中変更はDEV-03の正規引継ぎで可能。単一書き手、証拠と既存枠を保全する。
- 検証：各受入と関連回帰は合成のみ。固定した候補のProject既定 merge_check（型・lint・format・全体試験・launcher鮮度・差分確認）、正規ビルドと生成単一HTMLを照合。同版の原票・起動経路・試験実行有無を記録。コード変更を入れるTASKはノートPC Windows標準Edgeの隔離プロファイルで既定のポータブル確認と対象の代表操作。バッジの登録済み自宅PC／ノートPCと3段階・管理PCをProject／DEV-05の通常条件で照合する。実機でだけ実証すべき事項は自動試験で代用しない。本人操作の要否もProjectに従い、実データや通常プロファイルでの検証は不要。
- 保存スキーマ、制度ルールの出典・適用期間、既存端数規則、データの分離と保全、外部通信なしの単一HTMLを維持。補助試験・配布物はこのTASKの変更に必要な分だけ。前提と違う実装・仕様が見つかれば影響部分だけ設計へ戻し、独立なTASKは続行。設計レビューは実装レビューではない。本人の実装GO、push／PR・統合等の許可は別。運航の手番であり、本記録は発注しない。
