---
schema: 1
id: TASK-111
title: "貯金シミュレーションの正規モデル・残高計算を実装する"
kind: feature
status: READY
mode: strict
risk: high
owner:
branch: work/TASK-111
touches_paths: ["docs/product/**","src/domain/**","src/data/**","tests/**","Personal-Finance-Planner.html","docs/ai/tasks/TASK-111.md"]
verification: NOT_RUN
runtime: NOT_REQUIRED
ci: NOT_REQUESTED
next_action: "TASK-110 の統合後に運航が着手GOを確認"
shared:
---

# TASK-111｜貯金シミュレーションの正規モデル・残高計算を実装する

- 固定設計・許可・運用・端末と試験枠：[共通設計](../design/savings-and-web-20261213.md)。設計基点 `224dc6f27ee73492a2b8e093eee416fa81d2c8f0`、共通読取・適用版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60`。依存：[TASK-110](TASK-110.md) の統合成果。本記録は実装着手・発注ではない。
- 共通仕様の繰り返し／確定月別上書き／単発、停止、direct/breakdown、シナリオ1件を実装。計算関数は入力（開始時点・年月・警告値含む）だけで結果を生成し、ストレージ・時刻・外部通信へ依存しない。計算条件となるシナリオ設定は同期対象にし、再読込と別端末で同じ入力から同じ結果を得る。派生行は永続化しない。既存の家計試算や計算式は変えない。
- 合成の12月〜翌5月の手計算期待値で各行残高、最低日・月末・警告、同日2行、月末と閏年、月初残高、内訳連動、予定済みリビジョン、1か月上書き、停止、単発を照合。継続・改定・上書きを同時に含む組合せで再計算の同一性を確認。独立実装レビュー：要（円計算・順序・永続化する型、二重計上防止）。
