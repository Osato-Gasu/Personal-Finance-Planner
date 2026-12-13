---
schema: 1
id: TASK-103
title: "バックアップ復元で日時の末尾にNULと余分な文字列を含む値を拒否する"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-103
touches_paths: ["src/domain/state.ts", "tests/backup.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-103.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ確認と本人試用を後確認"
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

## 統合と確認結果

- 初回候補 b701fe2653fa85724d7500e29811db8d43d0e2b8（当担当 GPT-6.3 Astra／Medium、1/7）合格。自力修正・支援なし。正式試験・独立レビュー・統合時の共通読取版は適用版と一致。
- 3項目の不正末尾拒否・無書込と正常な通知抑制・再開を含む対象4ファイル94件、全体43ファイル938件、制度77件、NISA68件、iDeCo86件、総合28件が合格。型・lint・書式・ビルド・launcher鮮度・差分・ガバナンスも終了0（results.txt）。Windows隔離Edgeでfile://の6画面合格、通信・コンソールエラー・画面エラー0、終了0（portable.log）。
- 独立実装レビューは別担当 GPT-6.3 Astra／Medium、読み取り専用・一時実行。全4ファイルと候補の証拠を照合し、必須0件・任意0件、終了0（review.txt）。
- [候補指定CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49067209705) 成功、終了0。[製品PR #155](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/155) を 0d26e555800f6a5352d5ef7af2c5814d8c1c5c63 でMain統合。候補と統合版のtreeは 4b4ba991d9f7f651ea97b1b4c6b1f4a1422d4065 で一致。統合後に対象94件、全体938件、launcher鮮度を再確認し、すべて終了0。
- 記録枝は本票のみ。製品試験・独立レビュー・CIの証拠を再利用。通常バッジと本人試用は開発PC分も含め後確認TODO。自宅PC・実データ不使用。
