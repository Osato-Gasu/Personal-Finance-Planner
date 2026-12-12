---
schema: 1
id: TASK-097
title: "バックアップ日時の存在しない日付を復元前に拒否する"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-097
touches_paths: ["src/domain/state.ts", "tests/backup.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-097.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：ノートPC・開発PCの各段階の通常バッジと本人試用を後確認"
shared:
---

# TASK-097｜バックアップ日時の暦日検証

- 独立レビュー要。保存データ検証のため、試験済み候補の全差分と証拠を読み取り専用の別担当 GPT-6.3 Astra／Medium が確認する。必須指摘0件が条件。
- Main c1074ea23651ec53226e86ccd0079d8de86bff3b の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。停止対象を除く74件にREADYなし。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md と RULES.md。
- 着手解釈：合成の最終出力日時 2026-02-29T00:00:00.000Z が現行の検査を通り3月1日に解釈される。バックアップ3項目のISO年月日部分が実在しない場合は既存の日時エラーで拒否し、復元プレビュー前に止める。正常な閏日・時差表記・null、保存形式、通知計算は維持。既存の不正日時も検証対象。合成データで拒否・無書込と正常系、全体、必須検査、Windowsポータブル、CIと統合版を確認。
- 進行役の一貫対応依頼。担当セッション方式、当担当 GPT-6.3 Astra／Medium に実装・試験、別担当の手配、製品枝・記録枝のpushとPR、CI起動、機械門合格後の両Main統合を許可。初回1/7、自力修正未使用。
- Main管理はノートPC。登録Developmentのrepos実体・Git管理先・空き確認済み。当担当専用 work/Personal-Finance-Planner/TASK-097 配下の checkout・tmp・cache は統合確認と証拠保全後に撤収、evidence は保存。実データ・自宅PC不使用。指示によりノートPC・開発PCの各段階の通常バッジと本人試用はuser_trialで後確認。

## 統合と確認結果

- 初回候補 8363a6c819b870f8fef5bdb46482c5107b1efb52（1/7、当担当 GPT-6.3 Astra／Medium）合格。自力修正・支援未使用。試験・レビュー・統合前の共通規定の読取版は適用版と同一。
- 合成JSONの復元試験は修正前19件中3件失敗（終了1、red2.log）。最初の実行はvitestの探索に失敗し、プロセス内のPATHを絞って同じ依存と試験で再実行。修正後は対象4ファイル96件、全体43ファイル922件、個別の制度77件・NISA68件・iDeCo86件・総合28件、型・lint・書式・ビルド・launcher鮮度・差分・ガバナンス検査すべて終了0。Windows隔離Edgeのポータブル試験6画面も終了0、実行時通信・画面エラーなし（results.txt、target.log、full.log、portable.log）。
- 読み取り専用の別担当（起動指定 GPT-6.3 Astra／Medium）が試験済み全4ファイルと証拠を独立レビューし、必須0件・任意0件で終了（review.txt）。作業枝の[候補SHA指定CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49040032258) が成功、終了0。[製品PR #143](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/143) を 0a4a64ba382cccb7465d375c62cdf381c34d85c2 でMain統合。
- 統合版と候補のGit treeは b2a4ea480c927773c411ba98abeeed2b7fc7d9c1 で一致。統合版で対象96件・全体922件・launcher鮮度を再確認、すべて終了0（main-target.log、main-full.log、main-launcher.log）。記録枝は本票のみで製品差分なしのため製品の試験・レビュー・CI結果を再利用。
- 後確認TODO（user_trial）：ノートPC・開発PCの開発版・最新版・Main版の通常バッジ起動と代表操作、本人試用。隔離試験は通常バッジの確認に含めない。自宅PC・実データ不使用。
