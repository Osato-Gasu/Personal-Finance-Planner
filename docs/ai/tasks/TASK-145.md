---
schema: 1
id: TASK-145
title: "月末確定の旧保存応答で新しい編集を消さない"
kind: fix
status: DRAFT
mode: strict
risk: high
owner:
branch:
touches_paths: ["src/modules/month-end/month-end-view.ts","docs/ai/tasks/TASK-145.md"]
verification: PENDING
next_action: "独立設計レビュー後に仕様固定を判断"
---
# TASK-145｜月末確定の旧保存応答で新しい編集を消さない

- 起票元：2026-12-17 Gemini指摘 8。コード照合 Main `b6c60e02b32d0536947adefd8207a4f378e7c62a`。共通の今回読取版は ai-dev-workflow `f550aadde2fe7f870e2d2113425aea8e6eb891db` の AGENTS.md・RULES.md。適用版の固定は別工程。
- 対象：月末確定画面、単一HTMLの保存完了時描画。
- 受入：合成データで月A保存開始→月B→月Aで再編集→旧応答の順を作り、新しい金額・訂正理由を保持。旧Aの確定は1回、他月へ混入しない。初回と訂正、成功・失敗・競合を対照。単一HTMLを主対象とし、同期版は同じ入口で再現したときだけ対象化。TASK-142のイベント再読込とは別。
- 検証：合成データで修正前の失敗と修正後を対照。Projectの必須検査、関係するWeb・Windows単一HTML経路、既存動作の回帰を維持。
- 独立実装レビュー：要（保存・移行境界、データ消失防止と負例を確認）。
- 許可：この記録はDRAFT起票のみ。承認・実装・試験結果・発注・Main統合・配備を意味しない。
