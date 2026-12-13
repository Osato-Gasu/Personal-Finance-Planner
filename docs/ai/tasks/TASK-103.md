---
schema: 1
id: TASK-103
title: "バックアップ復元で日時の末尾にNULと余分な文字列を含む値を拒否する"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-103
touches_paths: ["src/domain/state.ts", "tests/backup.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-103.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "候補の試験と独立レビュー、CI、統合後確認"
shared:
---

# TASK-103｜バックアップ日時の不正な末尾を拒否する

- 独立実装レビュー要。復元データの保全に関わるため、読み取り専用の別担当 GPT-6.3 Astra／Medium が試験済み候補の全差分と同一SHAの証拠を照合する。必須指摘0件が条件。
- 基準Main 30c08c8e70270563d777d602eb4c0618f879f2aa の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。最大番号102、103未使用。共通直接適用。適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 再現条件。合成JSONの lastSuccessfulSaveAt、lastExportedAt、reminderDismissedUntil のいずれかに 9999-01-01T00:00:00Z の後ろに NUL と bad を付けると復元プレビューが通る。通知抑制期限の場合は未出力でも2026-12-13の警告が消える。対照を含む9件中3件失敗、終了1。
- 着手解釈。通常バックアップの復元プレビューに至る共通日時検証で、時刻以降の不正な末尾を拒否する。TASK-102の保存領域切替記録とは別経路。TASK-097・098と検証関数は共通だが、年月日の実在性・形式の検査を通った後に時刻末尾が無視される別の不具合。保存形式・通知計算・切替記録は変更しない。
- 合格条件。3項目ともNUL付きの不正値をプレビュー前に項目名付きで拒否し、書込なし。正常日時・日付のみ・時差・閏日・nullを保持し、未出力通知は期限前に抑制、期限当日に再開。合成データのみで対象・全体・個別試験、必須検査、Windows file://、CI、統合後確認を行う。
- ぴぴ合意の定型修正。担当セッション方式、当担当 GPT-6.3 Astra／Medium が実装・試験、指定の独立レビュー起動、製品枝・記録枝のpushとPR作成、合格後の両Main統合を担当。初回1/7、自力修正未使用。Main管理はノートPC。登録Developmentのrepos・Git管理先・専用workのcheckout・tmp・cache・evidenceと空きを照合。証拠保全後に専用作業木と一時物を撤収。通常バッジと本人試用は開発PC分も含めuser_trial。自宅PC・実データ不使用。
- 修正前のバックアップ試験は26件中、追加した不正末尾3件だけ失敗（終了1、red.log）。
