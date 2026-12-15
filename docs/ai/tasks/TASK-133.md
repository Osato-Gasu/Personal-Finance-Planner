---
schema: 1
id: TASK-133
title: "バックアップ通知を基準日の暦日で判定する"
kind: fix
status: DRAFT
mode: standard
risk: normal
owner:
branch: work/TASK-133
touches_paths: ["src/domain/backup.ts","tests/backup.test.ts","tests/settings-restore.test.ts","docs/ai/tasks/TASK-133.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "設計固定・独立設計レビュー待ち。実装着手不可"
shared:
---

# TASK-133｜バックアップ通知を基準日の暦日で判定する

- 起票元：2026-12-14／15 Geminiバグチェック。報告版 f40d3d28、bbfea2a0。照合Main `bbfea2a0296cddb6f2c4374e1eb05665303b9513`。共通参照版 ai-dev-workflow `ab69cf3a010f2a056ea51a433b7cd4bd47618471` の AGENTS.md／RULES.md。担当セッション方式を既定とし、着手時に正規担当・実行環境・許可・最新読取版を別途確認。
- 根拠：12/14 #2・#3。[backup.ts:14–35](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/bbfea2a0296cddb6f2c4374e1eb05665303b9513/src/domain/backup.ts#L14-L35) は基準日のUTC零時と時刻付き出力日を差し引く。保存時刻によって設定日数に達した暦日の通知が翌日になる。抑制期限も日付境界と時刻を混ぜる。TASK-095の通常の期限当日再開は既に合格、TASK-103の不正日時を復元で拒否する条件は維持する。
- 受入：基準日と最終出力日を同じ暦日基準で比べ、出力時刻にかかわらず設定日数に達した日に通知。保存済みの有効な抑制期限は期限日の前日まで抑制、期限当日は通常判定とする。設定・総合画面は同じ結果。旧保存のタイムゾーン表記を含め、実際の出力日を決める基準を既存の画面・保存仕様と照合してから固定する。保存時刻、通知間隔、復元の入力制約は変更しない。
- 対象試験：深夜／午後出力と境界前日・当日、月／年またぎ、未出力・期限あり、通常の7日停止と時刻付き期限を対照。NaNは直接呼出しの異常入力では起きるが、通常保存・復元での流入は未立証。既存入力拒否を崩さない範囲で照合し、別の製品修正としては扱わない。
- 独立実装レビュー：現範囲は通知判定のみで不要。保存・復元や金融計算に変更が及ぶ場合はDEV-04で再判定。
- 確認は変更と直接影響を中心に15分目安、1回50分上限。Projectの必須検査は維持、通常全件巡回は別扱い。合成データのみ。起票時点で独立設計レビュー・READY化・製品変更・実装試験・Main統合・配備は行わない。
