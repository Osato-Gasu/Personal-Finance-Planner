---
schema: 1
id: TASK-146
title: "旧データ引き継ぎの回復可能な失敗から再操作できるようにする"
kind: fix
status: DRAFT
mode: strict
risk: high
owner:
branch:
touches_paths: ["src/app/app.ts","docs/ai/tasks/TASK-146.md"]
verification: PENDING
next_action: "独立設計レビュー後に仕様固定を判断"
---
# TASK-146｜旧データ引き継ぎの回復可能な失敗から再操作できるようにする

- 起票元：2026-12-17 Gemini指摘 9。コード照合 Main `b6c60e02b32d0536947adefd8207a4f378e7c62a`。共通の今回読取版は ai-dev-workflow `f550aadde2fe7f870e2d2113425aea8e6eb891db` の AGENTS.md・RULES.md。適用版の固定は別工程。
- 対象：旧データ引き継ぎ画面と退避ダウンロード。
- 受入：合成データで事前検証失敗と未確定を区別。書き込み未実行を確認できる回復可能な失敗だけ、許される再試行・参照操作を復帰。競合敗者、結果不明は再読込・正規確認の保護を維持（TASK-057）。修復時のスキップ禁止を維持。
- 退避ダウンロードは使用前にURLを破棄せず、既存の遅延解放経路と整合。Web／対象Windowsブラウザで名前・内容・解放1回を確認。実データ移行や保存形式変更は対象外。
- 検証：合成データで修正前の失敗と修正後を対照。Projectの必須検査、関係するWeb・Windows単一HTML経路、既存動作の回帰を維持。
- 独立実装レビュー：要（保存・移行境界、データ消失防止と負例を確認）。
- 許可：この記録はDRAFT起票のみ。承認・実装・試験結果・発注・Main統合・配備を意味しない。
