---
schema: 1
id: TASK-132
title: "予算保存時の計算可否を表示と同じ基準日で確認する"
kind: fix
status: DRAFT
mode: strict
risk: high
owner:
branch: work/TASK-132
touches_paths: ["src/domain/budget.ts","src/app/store.ts","src/app/app.ts","tests/budget-store.test.ts","tests/budget-domain.test.ts","docs/ai/tasks/TASK-132.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "設計固定・独立設計レビュー待ち。実装着手不可"
shared:
---

# TASK-132｜予算保存時の計算可否を表示と同じ基準日で確認する

- 起票元：2026-12-14／15 Geminiバグチェック。報告版 f40d3d28、bbfea2a0。照合Main `bbfea2a0296cddb6f2c4374e1eb05665303b9513`。共通参照版 ai-dev-workflow `ab69cf3a010f2a056ea51a433b7cd4bd47618471` の AGENTS.md／RULES.md。担当セッション方式を既定とし、着手時に正規担当・実行環境・許可・最新読取版を別途確認。
- 根拠：12/15 #8。[budget.ts:343–353](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/bbfea2a0296cddb6f2c4374e1eb05665303b9513/src/domain/budget.ts#L343-L353) から基準日なしで両モードを計算。[Storeの保存前呼出し](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/bbfea2a0296cddb6f2c4374e1eb05665303b9513/src/app/store.ts#L114-L129) も日付を渡さず、auto-take-homeの参照年解決に届かず計算可能とみなす場合がある。表示には [注入可能なプロジェクト既存の基準日](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/bbfea2a0296cddb6f2c4374e1eb05665303b9513/src/app/app.ts#L458) がある。
- 受入：既存の保存前計算チェック対象の操作は、表示と同じ基準日で詳細・簡易の両モードを検証する。その日に解決できる給与連携が範囲を超える場合は保存・公開しない。正常値、未連携・未解決の現在の挙動、表示・計算式、既存のチェック対象外操作は維持。追加の必須入力・保存形式変更なし。
- 対象試験：合成Storeで表示と同じ日付・年を固定し、当年のauto-take-homeで範囲超過を保存前に拒否（writer呼出しなし・状態不変）。正常値と別年の対照、詳細／簡易、既存の未解決を確認。独立実装レビュー要（金融計算の範囲と保存入口）。
- 確認は変更と直接影響を中心に15分目安、1回50分上限。Projectの必須検査は維持、通常全件巡回は別扱い。合成データのみ。起票時点で独立設計レビュー・READY化・製品変更・実装試験・Main統合・配備は行わない。
