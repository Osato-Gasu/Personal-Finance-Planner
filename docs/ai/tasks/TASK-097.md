---
schema: 1
id: TASK-097
title: "バックアップ日時の存在しない日付を復元前に拒否する"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-097
touches_paths: ["src/domain/state.ts", "tests/backup.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-097.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "候補の試験・独立レビュー・CIと統合後確認。両端末のバッジはuser_trialで後確認"
shared:
---

# TASK-097｜バックアップ日時の暦日検証

- 独立レビュー要。保存データ検証のため、試験済み候補の全差分と証拠を読み取り専用の別担当 GPT-6.3 Astra／Medium が確認する。必須指摘0件が条件。
- Main c1074ea23651ec53226e86ccd0079d8de86bff3b の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。停止対象を除く74件にREADYなし。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md と RULES.md。
- 着手解釈：合成の最終出力日時 2026-02-29T00:00:00.000Z が現行の検査を通り3月1日に解釈される。バックアップ3項目のISO年月日部分が実在しない場合は既存の日時エラーで拒否し、復元プレビュー前に止める。正常な閏日・時差表記・null、保存形式、通知計算は維持。既存の不正日時も検証対象。合成データで拒否・無書込と正常系、全体、必須検査、Windowsポータブル、CIと統合版を確認。
- 進行役の一貫対応依頼。担当セッション方式、当担当 GPT-6.3 Astra／Medium に実装・試験、別担当の手配、製品枝・記録枝のpushとPR、CI起動、機械門合格後の両Main統合を許可。初回1/7、自力修正未使用。
- Main管理はノートPC。登録Developmentのrepos実体・Git管理先・空き確認済み。当担当専用 work/Personal-Finance-Planner/TASK-097 配下の checkout・tmp・cache は統合確認と証拠保全後に撤収、evidence は保存。実データ・自宅PC不使用。指示によりノートPC・開発PCの各段階の通常バッジと本人試用はuser_trialで後確認。
