---
schema: 1
id: TASK-143
title: "同期版の表示名と最終正常保存時刻を正しく保持する"
kind: fix
status: DRAFT
mode: strict
risk: high
owner:
branch:
touches_paths: ["src/app/web/sync.ts","docs/ai/tasks/TASK-143.md"]
verification: PENDING
next_action: "独立設計レビュー後に仕様固定を判断"
---
# TASK-143｜同期版の表示名と最終正常保存時刻を正しく保持する

- 起票元：2026-12-17 Gemini指摘 6。コード照合 Main `b6c60e02b32d0536947adefd8207a4f378e7c62a`。共通の今回読取版は ai-dev-workflow `f550aadde2fe7f870e2d2113425aea8e6eb891db` の AGENTS.md・RULES.md。適用版の固定は別工程。
- 対象：src/sync.ts、Store。
- 受入：改行を含む合成表示名を保存・再取得して行境界を保持し、保存が確定したときだけ最終正常保存時刻を更新する。失敗・409・無効入力では確定表示名と時刻を更新しない。別メンバーは不変。TASK-116の単行表示名・認可・オフライン制限・既存保存形式を維持。
- 検証：合成データで修正前の失敗と修正後を対照。Projectの必須検査、関係するWeb・Windows単一HTML経路、既存動作の回帰を維持。
- 独立実装レビュー：要（保存・移行境界、データ消失防止と負例を確認）。
- 許可：この記録はDRAFT起票のみ。承認・実装・試験結果・発注・Main統合・配備を意味しない。
