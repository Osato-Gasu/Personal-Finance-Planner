---
schema: 1
id: TASK-096
title: "バックアップ通知で存在しない基準日を翌月として扱わない"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-096
touches_paths: ["src/domain/backup.ts", "tests/backup.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-096.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "対象・全体試験、独立レビュー、手動CIと統合"
shared:
---

# TASK-096｜通知基準日の暦日検証

- Main c8b81cc4cb2f9c3b0f4281ca73a875d3bc90f5ef の入口・PROJECT・BACKLOG・作業枝・PR・稼働を照合。停止対象を除く73件でREADYなし。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md と RULES.md。
- 着手解釈：設定と総合画面で共有する通知判定の入口で、実在しない日を既存の基準日エラーにする。総合画面の基準日と同じ西暦0001〜9999の実在日を受け付ける。通知間隔・停止期限・保存形式・復元は維持する。合成データで未出力時に2026-02-29と2026-04-31を渡すと、現行コードは翌月に正規化して通知ありを返した（repro.txt）。画面からの不正日入力を前提としない関数単位の不具合。平年・短月・無効形式・有効な閏日と既存の通知境界を確認する。
- 進行役の一貫対応依頼で担当セッション方式。当担当 GPT-6.3 Astra／Medium が実装・自動試験、作業枝と記録枝のpush、PR・CI起動、合格後の両Main統合を担当。初回1/7、自力修正未使用。共通判定のため試験済みSHAの全差分と証拠を別の読み取り専用 Codex GPT-6.3 Astra／Medium（ephemeral）で独立レビュー。対象・全体・必須検査・必須指摘0件・CI成功を確認する。
- ノートPCでMain管理。登録済みDevelopment内のGit実体・空きとwork専用checkout・tmp・cache・evidenceを確認。合成データのみ。自宅PC不使用、実データ操作なし。進行役の決定によりバッジの未確認分（ノートPC・開発PC）はuser_trialで後確認する。
