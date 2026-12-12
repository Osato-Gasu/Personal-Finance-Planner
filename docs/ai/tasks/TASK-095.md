---
schema: 1
id: TASK-095
title: "バックアップ通知の7日間停止が明けた日に期限を再判定する"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-095
touches_paths: ["src/domain/backup.ts", "tests/settings-restore.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-095.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "対象・全体・独立レビュー・作業枝CIで初回候補を確認"
shared:
---

# TASK-095｜バックアップ通知の停止期限

- 基点 main e426ba57f131a256e274bbc9199d1e700ee61ec0。入口・PROJECT・BACKLOG、docs/ai/tasks の72件（DONE 59、MERGED 11、COMPLETED 1、BLOCKED 1、READY 0）、枝・PR・稼働を照合。091は7/7停止、093は返済で完了、094は別枝のiDeCoで進行中。095は履歴・枝・PRで未使用。
- 共通直接適用。適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md と RULES.md。本人代理依頼の担当セッション方式、当担当 GPT-6.3 Astra／Medium が初回実装・検証、独立レビュー手配、作業枝・完了記録枝のPRと手動CI、合格後のMain統合・統合後確認・DONE記録統合を担当。共有の通知判定のため読み取り専用の別実行で全差分・試験証拠・同期HTMLをレビューする。初回1/7、自力修正未使用。
- ノートPCをMain管理・統合担当とし登録済みDevelopmentのGit実体・空き、work専用checkout・tmp・cache・evidenceを確認。未push候補、作業枝再取得版、統合mainの各段階を隔離し合成データのみ使用。自宅PC不使用。開発PCバッジは後確認TODO。本人試用・通常プロファイル・実データには触れない。
- REQUIREMENTS §11 と DATA_MODEL §10 に従い、設定の「7日間通知しない」で保存した期限ちょうどに通常判定へ戻す。保存形式、最終出力日時、通知間隔、復元には手を加えない。未出力で2026年12月28日に押すと期限は2027年1月4日0時。1月3日まで非表示、4日に再表示が期待値。現行mainの selectBackupReminder は4日も非表示、5日から表示（evidence/repro.txt）。設定操作と総合画面が共有する判定を直し、期限前と期限当日、出力済みで期限内の場合を確認する。
