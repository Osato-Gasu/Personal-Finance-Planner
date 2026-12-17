---
schema: 1
id: TASK-142
title: "同期版の再読込で未保存編集と保存結果を失わない"
kind: fix
status: DRAFT
mode: strict
risk: high
owner:
branch:
touches_paths: ["src/app/web/sync.ts","docs/ai/tasks/TASK-142.md"]
verification: PENDING
next_action: "独立設計レビュー後に仕様固定を判断"
---
# TASK-142｜同期版の再読込で未保存編集と保存結果を失わない

- 起票元：2026-12-17 Gemini指摘 2。コード照合 Main `b6c60e02b32d0536947adefd8207a4f378e7c62a`。共通の今回読取版は ai-dev-workflow `f550aadde2fe7f870e2d2113425aea8e6eb891db` の AGENTS.md・RULES.md。適用版の固定は別工程。
- 対象：src/sync.ts。
- 受入：同期版で編集中と保存応答待ちを区別し、接続変化・ページ復帰で草稿を捨てない。明示の画面離脱は既存のアクセス制限のもと確認または同等の保全。保存は1回、成功後は正規応答／再取得と表示を一致させる。失敗・競合では成功表示や入力消去をしない。4イベントそれぞれを編集時と応答前で対照。
- TASK-135を再起票しない。認証失効時の表示保護、オフライン閲覧専用、楽観ロックは維持。月末画面内の年月往復はTASK-145。
- 検証：合成データで修正前の失敗と修正後を対照。Projectの必須検査、関係するWeb・Windows単一HTML経路、既存動作の回帰を維持。
- 独立実装レビュー：要（保存・移行境界、データ消失防止と負例を確認）。
- 許可：この記録はDRAFT起票のみ。承認・実装・試験結果・発注・Main統合・配備を意味しない。
