---
schema: 1
id: TASK-141
title: "家計簿のカテゴリ操作と世帯残額の表示を直す"
kind: fix
status: DRAFT
mode: standard
risk: normal
owner:
branch:
touches_paths: ["src/modules/budget/budget-view.ts","docs/ai/tasks/TASK-141.md"]
verification: PENDING
next_action: "独立設計レビュー後に仕様固定を判断"
---
# TASK-141｜家計簿のカテゴリ操作と世帯残額の表示を直す

- 起票元：2026-12-17 Gemini指摘 1・4・5。コード照合 Main `b6c60e02b32d0536947adefd8207a4f378e7c62a`。共通の今回読取版は ai-dev-workflow `f550aadde2fe7f870e2d2113425aea8e6eb891db` の AGENTS.md・RULES.md。適用版の固定は別工程。
- 対象：src/ui/budget-view.ts。
- 受入：無効な現在所属を明示し、有効な移動先を本人が選んだときだけ保存できる。自動移動・無効先への保存はしない（TASK-090維持）。有効先0件でも既存行の一覧と案内を維持。
- 世帯残額だけを支出超過時に視覚＋文字で強調し、0・正・未計算では強調しない。計算値と既存の支出状態表示は維持し、見出し文言で判定しない。
- 選択中カテゴリの削除が成功したときは同じ描画で「すべて」と一覧を一致させ、移動先の費目を見せる。取消・失敗・別カテゴリ操作では有効な選択を維持。他の絞り込み・並び順は維持。
- 検証：合成データで修正前の失敗と修正後を対照。Projectの必須検査、関係するWeb・Windows単一HTML経路、既存動作の回帰を維持。
- 独立実装レビュー：現範囲の表示・入力制御に限り自己検証。保存・計算へ広がる場合はDEV-04で再判定。
- 許可：この記録はDRAFT起票のみ。承認・実装・試験結果・発注・Main統合・配備を意味しない。
