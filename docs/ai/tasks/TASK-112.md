---
schema: 1
id: TASK-112
title: "貯金シミュレーション表と個別編集・CSVを追加する"
kind: feature
status: READY
mode: strict
risk: high
owner:
branch: work/TASK-112
touches_paths: ["docs/product/**","src/modules/**","src/app/**","src/styles/**","tests/**","tools/**","Personal-Finance-Planner.html","docs/ai/tasks/TASK-112.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "TASK-111 の統合後に運航が着手GOを確認"
shared:
---

# TASK-112｜貯金シミュレーション表と個別編集・CSVを追加する

- 固定設計・許可・運用・端末と試験枠：[共通設計](../design/savings-and-web-20261213.md)。設計基点 `224dc6f27ee73492a2b8e093eee416fa81d2c8f0`、共通読取・適用版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60`。依存：[TASK-111](TASK-111.md) の統合成果。本記録は実装着手・発注ではない。
- 単一シナリオの費目・月日・収支・残高に、折りたたみの2階層入力、最低残高と日付、月末、警告を表示。適用範囲は「この月だけ」既定、「この月以降」「元ルール」の選択と実際の影響期間を保存前に示す。取消・409・オフラインでは確定扱いしない。
- CSVは現在の表を本人操作で書き出し、Sheetsで開ける。Sheets API・自動送信なし。費目などの文字列は引用・改行・先頭の式相当表記をリテラル扱いにし、収支・残高の数値列は数値として読める。320pxで横はみ出しなし。VMで表・折りたたみ・三範囲・CSV、PC／iPhoneの画面と同期、合成期待表との一致を確認。製品要件に表・編集・書出しの契約を反映。本人原表の照合は別のuser_trial。独立実装レビュー：要（支出等の表示・保存・CSVへの書出し範囲）。
