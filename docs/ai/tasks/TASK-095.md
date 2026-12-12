---
schema: 1
id: TASK-095
title: "バックアップ通知の7日間停止が明けた日に期限を再判定する"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-095
touches_paths: ["src/domain/backup.ts", "tests/settings-restore.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-095.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：開発PCの接続復旧後にバッジ確認。通常の入口・プロファイルによる本人試用は後確認"
shared:
---

# TASK-095｜バックアップ通知の停止期限

- 基点 main e426ba57f131a256e274bbc9199d1e700ee61ec0。入口・PROJECT・BACKLOG、docs/ai/tasks の72件（DONE 59、MERGED 11、COMPLETED 1、BLOCKED 1、READY 0）、枝・PR・稼働を照合。091は7/7停止、093は返済で完了、094は別枝のiDeCoで進行中。095は履歴・枝・PRで未使用。
- 共通直接適用。適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md と RULES.md。本人代理依頼の担当セッション方式、当担当 GPT-6.3 Astra／Medium が初回実装・検証、独立レビュー手配、作業枝・完了記録枝のPRと手動CI、合格後のMain統合・統合後確認・DONE記録統合を担当。共有の通知判定のため読み取り専用の別実行で全差分・試験証拠・同期HTMLをレビューする。初回1/7、自力修正未使用。
- ノートPCをMain管理・統合担当とし登録済みDevelopmentのGit実体・空き、work専用checkout・tmp・cache・evidenceを確認。未push候補、作業枝再取得版、統合mainの各段階を隔離し合成データのみ使用。自宅PC不使用。開発PCバッジは後確認TODO。本人試用・通常プロファイル・実データには触れない。
- REQUIREMENTS §11 と DATA_MODEL §10 に従い、設定の「7日間通知しない」で保存した期限ちょうどに通常判定へ戻す。保存形式、最終出力日時、通知間隔、復元には手を加えない。未出力で2026年12月28日に押すと期限は2027年1月4日0時。1月3日まで非表示、4日に再表示が期待値。現行mainの selectBackupReminder は4日も非表示、5日から表示（evidence/repro.txt）。設定操作と総合画面が共有する判定を直し、期限前と期限当日、出力済みで期限内の場合を確認する。

## 統合と確認結果

- 巡回の継続指示で、当担当による作業枝・DONE記録枝へのpush、両PR作成とMain統合を明示許可。再開・試験・独立レビュー・統合前の共通読取版は適用版と同じ fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md／RULES.md。
- 初回候補 ed7510dba93740da510a838d9b28674ca7f58e56（1／7、担当セッション GPT-6.3 Astra／Medium）。通知の停止期限と基準日が一致したら通常判定に戻す。修正前の対象46件中1件失敗（終了1）、修正後は対象46件・全体908件合格（終了0）。独立レビュー必須0件。任意の出力済みケースは期限超過・期限内とも追加確認。[初回CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49031079531) 成功。
- TASK-094の統合でmainが8146eeebee2619dbcd4f505f4f07fc6260eb6a26へ進んだため、これを取り込み競合した起動HTMLを再生成。最終候補 f0686d333919e81c0ac4cf348351fbbe5c3f6d21 は同じ実装・試験を維持し、最新mainとのHTML差分は比較演算子の1文字のみ。製品の自力修正・支援は未使用。
- 最終候補は対象3ファイル46件・全体43ファイル913件、型・lint・書式・launcher鮮度・差分・ガバナンス検査すべて終了0。独立再レビューで比較元と候補の取り違えがあったため両SHAを明記して再依頼。codex exec、GPT-6.3 Astra／Medium、読み取り専用・ephemeralで最終候補を確認し必須0件・任意0件、合格。証拠は updated.txt、labeled-review.md。
- [最終候補の手動CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49033133416) 成功。[製品PR #139](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/139) を 556ac496b16ba916e3bb1c51dec63955d835364c でMain統合。候補と統合版のGit tree一致。統合版で対象46件・全体913件・launcher鮮度がすべて終了0（postmerge.txt）。
- ノートPCの隔離Edgeで最終候補の未push版、作業枝再取得版、Main統合版を専用配置から起動。Main入口は相対配置を保ち呼出先を隔離プロファイルに限定。HTML SHA-256 は3段階とも 5B7511C95A0F9E0E0AF372ED05E354F8B7A691EB1B6DA718CC2A2276B05483F2。合成データで12月28日に停止し、設定・総合の両画面で1月3日に非表示、4日に再表示。各段階で終了0、ページエラー・外部通信なし（updated-dev.log、updated-latest.log、main.log）。
- 後確認TODO：接続復旧後の開発PCバッジ確認と、通常の入口・プロファイルでの本人試用。自宅PC・実データは使用していない。
