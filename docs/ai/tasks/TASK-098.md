---
schema: 1
id: TASK-098
title: "バックアップ日時に年だけの値や非ISO日付が混入した復元を拒否する"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-098
touches_paths: ["src/domain/state.ts", "tests/backup.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-098.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：両端末の通常バッジと本人試用を後確認"
shared:
---

# TASK-098｜バックアップ日時の完全な年月日を確認する

- 独立レビュー要。復元時のデータ保全に関わるため、読み取り専用の別担当 GPT-6.3 Astra／Medium が試験済み候補の全差分と証拠を確認。必須0件を条件とする。
- Main 220330141d372d87658bedec01611d6ea78f9272 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。停止対象を除く75件にREADYなし。新規、共通直接適用。適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md と RULES.md。
- 着手解釈：通知抑制期限の文字列「9999」を日時として解釈すると9999年まで未出力警告が消える。既存のISO日時検証で完全な年月日を必須にし、3項目とも年だけ・年月だけ・非ISO日付をプレビュー前に拒否する。合成JSONで拒否と無書込、日付のみ・時差・閏日・nullの保持を確認。通知計算・形式・移行は変えない。対象・全体・個別・必須検査・Windowsポータブル・CI・統合版を確認。
- 進行役の一貫対応依頼。担当セッション方式、当担当 GPT-6.3 Astra／Medium が実装・試験・別担当手配・製品枝と記録枝のpush・PR・CI・機械門通過後の両Main統合を担当。初回1/7、自力修正未使用。
- Main管理はノートPC。当担当が登録Developmentのrepos実体・Git管理先と空きを照合。専用 work/Personal-Finance-Planner/TASK-098 の checkout・tmp・cache は統合後確認・証拠保全後に撤収、evidence は保存。実データ・自宅PC不使用。両端末の各段階の通常バッジと本人試用は依頼によりuser_trialで後確認。
- 初回実装 e272f91f7d67e1b21fd0df02b836f3a89b91ce1a は対象・全体合格後、票の状態値3項目が規定外でガバナンス検査終了1。履歴を保持し、票だけを訂正して同一実装を再検査。製品修正枠は未使用。

## 統合と確認結果

- 初回実装（1/7、当担当 GPT-6.3 Astra／Medium）の票訂正後の試験済み候補 376d9fc1b67b321455dcf0cbb0ff90cd5d0eec36 が合格。自力修正・支援未使用。試験・レビュー・統合前の共通読取版は適用版と一致。
- 合成JSONの修正前22件中、追加3件が失敗（終了1、red.log）。候補で対象4ファイル116件・全体43ファイル925件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・書式・launcher鮮度・差分・ガバナンス検査すべて終了0。Windows隔離Edgeのポータブル試験6画面は終了0、実行時通信・コンソールエラー・画面エラー0（results.txt、target2.log、full2.log、portable.log）。
- 読み取り専用の別担当 GPT-6.3 Astra／Medium が全4ファイルと同一候補の証拠を独立レビュー。必須0件・任意0件で終了（review.txt）。[候補SHA指定CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49043651691) 成功、終了0。[製品PR #145](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/145) を 4e19ac95f7d72cb8d2471f879b491b86140728c1 でMain統合。
- 統合版と候補のGit treeは 4dd15df54da929222a7b8ded45ef3c2fb5410dd4 で一致。統合版の対象116件・全体925件・launcher鮮度を再確認、すべて終了0（main-target.log、main-full.log、main-launcher.log）。記録枝は本票だけのため製品の試験・独立レビュー・CI結果を再利用。
- user_trial：両端末の開発版・最新版・Main版の通常バッジ起動・代表操作と本人試用は後確認。隔離試験を通常バッジの確認には含めない。自宅PC・実データ不使用。
