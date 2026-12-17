---
schema: 1
id: TASK-144
title: "貯金表の表示期間を安全に制限する"
kind: fix
status: DRAFT
mode: standard
risk: normal
owner:
branch:
touches_paths: ["src/app/web/savings-view.ts","docs/ai/tasks/TASK-144.md"]
verification: PENDING
next_action: "独立設計レビュー後に仕様固定を判断"
---
# TASK-144｜貯金表の表示期間を安全に制限する

- 起票元：2026-12-17 Gemini指摘 7。コード照合 Main `b6c60e02b32d0536947adefd8207a4f378e7c62a`。共通の今回読取版は ai-dev-workflow `f550aadde2fe7f870e2d2113425aea8e6eb891db` の AGENTS.md・RULES.md。適用版の固定は別工程。
- 対象：貯金表の表示終了月と表示用計算・描画。
- 受入：通常期間と合意した上限ちょうどは表示、上限の1か月超および異常に長い指定は表示用計算・DOM生成より前に案内し、直前の表と訂正操作を維持する。CSVは適用済みの有効な表示範囲と一致。
- 表示期間上限は120か月をDRAFT案とし、既存仕様・利用範囲との整合と計測を経て固定する。TASK-112の保存前検査、計算式、保存可能な計画期間は短縮しない。
- 検証：合成データで修正前の失敗と修正後を対照。Projectの必須検査、関係するWeb・Windows単一HTML経路、既存動作の回帰を維持。
- 独立実装レビュー：現範囲の表示・入力制御に限り自己検証。保存・計算へ広がる場合はDEV-04で再判定。
- 許可：この記録はDRAFT起票のみ。承認・実装・試験結果・発注・Main統合・配備を意味しない。
