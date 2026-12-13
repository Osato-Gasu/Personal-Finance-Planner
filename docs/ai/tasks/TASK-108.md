---
schema: 1
id: TASK-108
title: "永続化の境界と既存データの移行を整える"
kind: feature
status: READY
mode: strict
risk: high
owner:
branch: work/TASK-108
touches_paths: ["src/data/**","src/domain/**","src/app/**","tests/**","tools/**","Personal-Finance-Planner.html","docs/ai/tasks/TASK-108.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "運航が着手GOを確認"
shared:
---

# TASK-108｜永続化の境界と既存データの移行を整える

- 固定設計・許可・運用・端末と試験枠：[共通設計](../design/savings-and-web-20261213.md)。設計基点 `224dc6f27ee73492a2b8e093eee416fa81d2c8f0`、共通読取・適用版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60`。依存：なし。本記録は実装着手・発注ではない。
- 現行storage-repositoryとlocalStorage／Windows file:// のIndexedDB／月末実績の入口を棚卸しし、保存・移行の境界を共通化。現行AppState v10と既存形式・ローカルrevisionは互換にし、必要なschemaVersion移行だけを明示する。クラウドrevisionとローカルの世代は別。v1〜現行の対応範囲、プレビュー確定前は書込みなし、同じ変換を繰り返しても結果不変。
- 正本を一度だけ選ぶ手順、JSONバックアップ・完全復旧用アーカイブの区別、移送用データの棚卸しと合成フィクスチャまで。選択時にモジュール／月末履歴・確定／対象数を表示・照合し、読み出しや変換だけでは旧側を書き換えない。D1への取込・切替は110。同じインストールで既存保存・復元、金額・計算、通常バッジの挙動を変えない。
- 合成で旧localStorage、現行IndexedDB、通常JSON、完全アーカイブを個別に照合し、複数候補を自動合成しないこと、履歴不足・破損・取消・競合時の無変更を確認。Windows file:// は登録ノートPCの既存入口に対応する隔離確認。独立実装レビュー：要（現行正本・移行・保存の互換と保全）。
