---
schema: 1
id: TASK-132
title: "予算保存時の計算可否を表示と同じ基準日で確認する"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-132
touches_paths: ["src/domain/budget.ts","src/app/store.ts","src/app/app.ts","src/app/web/editor.ts","src/modules/budget/budget-view.ts","src/modules/take-home/take-home-view.ts","tests/budget-store.test.ts","tests/budget-domain.test.ts","Personal-Finance-Planner.html","docs/ai/tasks/TASK-132.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-132｜予算保存時の計算可否を表示と同じ基準日で確認する

- 起票元：2026-12-14／15 Geminiバグチェック。報告版 f40d3d28、bbfea2a0。照合Main `bbfea2a0296cddb6f2c4374e1eb05665303b9513`。共通参照版 ai-dev-workflow `ab69cf3a010f2a056ea51a433b7cd4bd47618471` の AGENTS.md／RULES.md。担当セッション方式を既定とし、着手時に正規担当・実行環境・許可・最新読取版を別途確認。
- 根拠：12/15 #8。[budget.ts:343–353](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/bbfea2a0296cddb6f2c4374e1eb05665303b9513/src/domain/budget.ts#L343-L353) から基準日なしで両モードを計算。[Storeの保存前呼出し](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/bbfea2a0296cddb6f2c4374e1eb05665303b9513/src/app/store.ts#L114-L129) も日付を渡さず、auto-take-homeの参照年解決に届かず計算可能とみなす場合がある。表示には [注入可能なプロジェクト既存の基準日](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/bbfea2a0296cddb6f2c4374e1eb05665303b9513/src/app/app.ts#L458) がある。
- 受入：既存の保存前計算チェック対象の操作は、表示と同じ基準日で詳細・簡易の両モードを検証する。その日に解決できる給与連携が範囲を超える場合は保存・公開しない。正常値、未連携・未解決の現在の挙動、表示・計算式、既存のチェック対象外操作は維持。追加の必須入力・保存形式変更なし。
- 対象試験：合成Storeで表示と同じ日付・年を固定し、当年のauto-take-homeで範囲超過を保存前に拒否（writer呼出しなし・状態不変）。正常値と別年の対照、詳細／簡易、既存の未解決を確認。独立実装レビュー要（金融計算の範囲と保存入口）。
- 確認は変更と直接影響を中心に15分目安、1回50分上限。Projectの必須検査は維持、通常全件巡回は別扱い。合成データのみ。起票時点で独立設計レビュー・READY化・製品変更・実装試験・Main統合・配備は行わない。

## 2026-12-16 00:50 JST 運航決定・設計確定

- 通常版は端末暦日、同期版は東京暦日。app.ts・web/editor.tsから各表示とStoreへ同一の供給元を渡し、UTC保存時刻と分離。budget-view.tsの表示1回ごと、書込ゲート通過後の保存処理1回ごとに日付を一度取得。表示日と異なれば保存せず、入力を保持して再表示し再確認を求める。連携解除時も旧表示額を流用しない。両モードを同一日で検査し、超過時にwriter・同期commit・購読通知0、世代・保存版不変。年越し、正常、別年、未解決、非表示モード、除外3操作を検証。独立実装レビュー必須。
- 基準Main 88da26595baecd5beb7af808542f886154a8e37c、共通直接適用 bee4dff189a39e065ddb615f8a01bdd53e4e88b9 の AGENTS.md・RULES.md。設計枝 9646293e276bc5e0a3931529e88f987aa077381c の本票だけを継承。旧記載は起票時の履歴。生成HTMLはビルド同期のみ。担当セッション方式、Astra Low、独立実装レビューは132がMedium、133も運航指示でLow、統合直前はMedium。候補上限7、初回1・自力修正1、以後DEV-03。隔離先 Development/work/Personal-Finance-Planner/TASK-132/checkout。合成データ、ホスト事前検証後に正式VM試験、必須0件で製品PR・Main統合・統合後確認・DONE記録統合・バッジ自動同期（起動なし）。

- 独立設計再照合 Astra Medium 必須0件でREADY化後に実装。設計1ace59a、READY e41e25e。手取り範囲超過の両モードと年越しの3件が修正前に失敗。初期検査のlintと簡易DOM描画2件を候補固定前に修正。対象・関連91件、全体1046件成功。初回候補1、残6。 ホスト事前検証のみ。初回npmのPATH解決失敗後、プロセス内のPathを明示し型・lint・整形・全体・ビルド・launcher照合・差分検査終了0。正式VM試験と独立実装レビューは未判定。原票は各TASKのevidenceに保全。

- 初回 e1b8ea05c5d3d1dce9b2c2c54405dc31e56d251c はVM13工程終了0、独立DEV-04 Medium必須2件・任意0件。設計済みの再操作と旧表示額流用禁止を満たすため手取り画面の連携・解除にも表示日を渡し、Storeで書込時と照合。集計モード・連携方法の変更は日付変更時に選択を保持して明示的な再確認ボタンを表示。解除の回帰検査は修正前1件失敗、修正後31件合格。ホスト合成Edgeの再確定2経路、全体1047件合格。直系2件目、自力修正1件消化、支援未使用、残5件。既存試験と判定は不変。

- 候補 34a9ddaaa004eb3759b50120c773063a4b59ea6b はWindows VMの対象92件・全体1047件、Web、型・lint・整形・launcher・制度別4組・ビルド・Edge単一HTMLの全13工程が終了0。原票13件と全498ファイルを照合。独立DEV-04再レビューは codex exec -m gpt-6.3-astra Medium read-only --ephemeral 終了0、必須0・任意0。手取り画面の年越し解除と同期版の日付境界はStore回帰とコード照合。共通読取版は開始時と同一。

- 製品PR #216、統合直前Medium再照合は必須0・任意0、枝先 1cc10aaac712e735e41349abb25fba8193c38448 でGovernance CI 49600336777成功。統合Main 219394669cd290638da0c648dc994f6f1dea1d4a と同一ツリー。2026-12-16 統合後VMの対象92件・全体1047件・Web・Edge単一HTML6経路を含む全13工程終了0。原票13件とアーカイブSHA-256照合済み。共通最新読取版は開始時と同一。証拠はTASK-132/evidenceに保全。実起動・本人試用は後確認。
