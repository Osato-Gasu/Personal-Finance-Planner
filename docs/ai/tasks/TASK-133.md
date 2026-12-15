---
schema: 1
id: TASK-133
title: "バックアップ通知を基準日の暦日で判定する"
kind: fix
status: DONE
mode: standard
risk: normal
owner:
branch: work/TASK-133
touches_paths: ["src/domain/backup.ts","tests/backup.test.ts","tests/settings-restore.test.ts","Personal-Finance-Planner.html","docs/ai/tasks/TASK-133.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：実機・本人試用を後確認"
shared:
---

# TASK-133｜バックアップ通知を基準日の暦日で判定する

- 起票元：2026-12-14／15 Geminiバグチェック。報告版 f40d3d28、bbfea2a0。照合Main `bbfea2a0296cddb6f2c4374e1eb05665303b9513`。共通参照版 ai-dev-workflow `ab69cf3a010f2a056ea51a433b7cd4bd47618471` の AGENTS.md／RULES.md。担当セッション方式を既定とし、着手時に正規担当・実行環境・許可・最新読取版を別途確認。
- 根拠：12/14 #2・#3。[backup.ts:14–35](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/bbfea2a0296cddb6f2c4374e1eb05665303b9513/src/domain/backup.ts#L14-L35) は基準日のUTC零時と時刻付き出力日を差し引く。保存時刻によって設定日数に達した暦日の通知が翌日になる。抑制期限も日付境界と時刻を混ぜる。TASK-095の通常の期限当日再開は既に合格、TASK-103の不正日時を復元で拒否する条件は維持する。
- 受入：基準日と最終出力日を同じ暦日基準で比べ、出力時刻にかかわらず設定日数に達した日に通知。保存済みの有効な抑制期限は期限日の前日まで抑制、期限当日は通常判定とする。設定・総合画面は同じ結果。旧保存のタイムゾーン表記を含め、実際の出力日を決める基準を既存の画面・保存仕様と照合してから固定する。保存時刻、通知間隔、復元の入力制約は変更しない。
- 対象試験：深夜／午後出力と境界前日・当日、月／年またぎ、未出力・期限あり、通常の7日停止と時刻付き期限を対照。NaNは直接呼出しの異常入力では起きるが、通常保存・復元での流入は未立証。既存入力拒否を崩さない範囲で照合し、別の製品修正としては扱わない。
- 独立実装レビュー：現範囲は通知判定のみで不要。保存・復元や金融計算に変更が及ぶ場合はDEV-04で再判定。
- 確認は変更と直接影響を中心に15分目安、1回50分上限。Projectの必須検査は維持、通常全件巡回は別扱い。合成データのみ。起票時点で独立設計レビュー・READY化・製品変更・実装試験・Main統合・配備は行わない。

## 2026-12-16 00:50 JST 運航決定・設計確定

- 最終出力・抑制期限はそれぞれZ・正負オフセット・時差なし・日付のみで先頭の記載日を採る。UTC保存が日本時間の前日になる場合、例えば日本時間1月2日午前1時の出力は記載日1月1日となり、7日通知は1月8日。この扱いで確定。期限当日は通常判定、間隔未達なら非通知。未出力、月年境界、設定と総合の一致、復元拒否を維持。Gemini隔離試行との重複防止。
- 基準Main 88da26595baecd5beb7af808542f886154a8e37c、共通直接適用 bee4dff189a39e065ddb615f8a01bdd53e4e88b9 の AGENTS.md・RULES.md。設計枝 9646293e276bc5e0a3931529e88f987aa077381c の本票だけを継承。旧記載は起票時の履歴。生成HTMLはビルド同期のみ。担当セッション方式、Astra Low、独立実装レビューは132がMedium、133も運航指示でLow、統合直前はMedium。候補上限7、初回1・自力修正1、以後DEV-03。隔離先 Development/work/Personal-Finance-Planner/TASK-133/checkout。合成データ、ホスト事前検証後に正式VM試験、必須0件で製品PR・Main統合・統合後確認・DONE記録統合・バッジ自動同期（起動なし）。
- 暦日差が設定日数以上で通知。記載日の時差変換なし。期限前日まで抑制、当日は通常判定。未出力、月年境界、設定と総合、復元拒否を確認。今回の実装は本スレッドで一元管理。

- 独立設計再照合 Astra Medium 必須0件でREADY化後に実装。設計78a638a、READY e9d1a84。修正前は記載日境界3件失敗。対象・関連68件、全体1049件成功。132統合後に最新Mainと生成HTMLを照合するため、これは実装途中の保全版。正式候補未固定。 ホスト事前検証のみ。初回npmのPATH解決失敗後、プロセス内のPathを明示し型・lint・整形・全体・ビルド・launcher照合・差分検査終了0。正式VM試験と独立実装レビューは未判定。原票は各TASKのevidenceに保全。

- 保全版 6360b1c1be231fd4ece86414919283ce3e2e6f5e を維持し、TASK-132完了後の基準Main 5b33ea30b7a1dc5c3a92dd796db1a12bdd007c7c を取り込み。競合は生成HTMLのみでビルド再生成。関連68件を再確認。初回候補1件・残6、自力修正と支援は未使用。共通読取版は開始時と同一。

- 初回候補 e381f6e8538eedc6e2f858157bc1293b2f992a55。Windows VMで対象68件・全体1053件、Web、型・lint・整形・launcher・制度別4組・ビルド・Edge単一HTML6経路の全13工程終了0。設定と総合の4条件各2画面で判定が一致。独立実装レビュー codex exec -m gpt-6.3-astra Low read-only --ephemeral 終了0、必須0・任意0。原票13件・全499ファイル一致。共通読取版は開始時と同一。

- 2026-12-16 製品PR #218。統合直前Medium独立再照合は終了0、必須0・任意0。枝先 258b0fad8beded11ac33549df5a72379a8d2668e でGovernance CI 49618208153成功。統合Main ed360db09488f5917fc8258653f002b6d84f4c8c と同一ツリー。統合後Windows VMで対象68件・全体1053件・Web・Edge単一HTML6経路を含む全13工程終了0。原票13件とアーカイブのSHA-256照合済み。共通AGENTS.md・RULES.mdの最新読取版は開始時と同一。TASK-133/evidenceに証拠保全。本人試用は後確認。
