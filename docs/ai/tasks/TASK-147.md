---
schema: 1
id: TASK-147
title: "貯金表で費目・収支の訂正後に古いエラーを消す"
kind: fix
status: DRAFT
mode: standard
risk: normal
owner:
branch:
touches_paths: ["src/app/web/savings-view.ts","docs/ai/tasks/TASK-147.md"]
verification: PENDING
next_action: "独立設計レビュー後に仕様固定を判断"
---
# TASK-147｜貯金表で費目・収支の訂正後に古いエラーを消す

- 起票元：2026-12-17 Gemini指摘 10。コード照合 Main `b6c60e02b32d0536947adefd8207a4f378e7c62a`。共通の今回読取版は ai-dev-workflow `f550aadde2fe7f870e2d2113425aea8e6eb891db` の AGENTS.md・RULES.md。適用版の固定は別工程。
- 対象：貯金表の単発・繰り返し編集。
- 受入：費目名または収支種別の変更で直前の検証結果を消すが、その時点では保存・版更新しない。再確認時に不正が残れば再表示し、適正条件だけ確定後に保存。既存の日付・金額・対象者エラー消去（TASK-124〜131、136〜140）の対象と保存制約を維持。
- 検証：合成データで修正前の失敗と修正後を対照。Projectの必須検査、関係するWeb・Windows単一HTML経路、既存動作の回帰を維持。
- 独立実装レビュー：現範囲の表示・入力制御に限り自己検証。保存・計算へ広がる場合はDEV-04で再判定。
- 許可：この記録はDRAFT起票のみ。承認・実装・試験結果・発注・Main統合・配備を意味しない。
