---
schema: 1
id: TASK-098
title: "バックアップ日時に年だけの値や非ISO日付が混入した復元を拒否する"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-098
touches_paths: ["src/domain/state.ts", "tests/backup.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-098.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "合成JSONで拒否と無書込を確認し、必須検査と独立レビューを行う"
shared:
---

# TASK-098｜バックアップ日時の完全な年月日を確認する

- 独立レビュー要。復元時のデータ保全に関わるため、読み取り専用の別担当 GPT-6.3 Astra／Medium が試験済み候補の全差分と証拠を確認。必須0件を条件とする。
- Main 220330141d372d87658bedec01611d6ea78f9272 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。停止対象を除く75件にREADYなし。新規、共通直接適用。適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md と RULES.md。
- 着手解釈：通知抑制期限の文字列「9999」を日時として解釈すると9999年まで未出力警告が消える。既存のISO日時検証で完全な年月日を必須にし、3項目とも年だけ・年月だけ・非ISO日付をプレビュー前に拒否する。合成JSONで拒否と無書込、日付のみ・時差・閏日・nullの保持を確認。通知計算・形式・移行は変えない。対象・全体・個別・必須検査・Windowsポータブル・CI・統合版を確認。
- 進行役の一貫対応依頼。担当セッション方式、当担当 GPT-6.3 Astra／Medium が実装・試験・別担当手配・製品枝と記録枝のpush・PR・CI・機械門通過後の両Main統合を担当。初回1/7、自力修正未使用。
- Main管理はノートPC。当担当が登録Developmentのrepos実体・Git管理先と空きを照合。専用 work/Personal-Finance-Planner/TASK-098 の checkout・tmp・cache は統合後確認・証拠保全後に撤収、evidence は保存。実データ・自宅PC不使用。両端末の各段階の通常バッジと本人試用は依頼によりuser_trialで後確認。
- 初回実装 e272f91f7d67e1b21fd0df02b836f3a89b91ce1a は対象・全体合格後、票の状態値3項目が規定外でガバナンス検査終了1。履歴を保持し、票だけを訂正して同一実装を再検査。製品修正枠は未使用。
