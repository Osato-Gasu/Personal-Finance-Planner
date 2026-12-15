---
schema: 1
id: TASK-131
title: "オフライン閲覧副本の破損から復旧し、一時HTTP障害では削除しない"
kind: fix
status: DRAFT
mode: strict
risk: high
owner:
branch: work/TASK-131
touches_paths: ["src/sync/client.ts","tests/sync.test.ts","docs/ai/tasks/TASK-131.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "設計固定・独立設計レビュー待ち。実装着手不可"
shared:
---

# TASK-131｜オフライン閲覧副本の破損から復旧し、一時HTTP障害では削除しない

- 起票元：2026-12-14／15 Geminiバグチェック。報告版 f40d3d28、bbfea2a0。照合Main `bbfea2a0296cddb6f2c4374e1eb05665303b9513`。共通参照版 ai-dev-workflow `ab69cf3a010f2a056ea51a433b7cd4bd47618471` の AGENTS.md／RULES.md。担当セッション方式を既定とし、着手時に正規担当・実行環境・許可・最新読取版を別途確認。
- 根拠：12/15 #6・#7。[client.ts:30–56](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/bbfea2a0296cddb6f2c4374e1eb05665303b9513/src/sync/client.ts#L30-L56) はJSON・日時・業務データ検証エラーを投げ、同じ読取関数を通る remember でも復旧できない。[client.ts:147–155](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/bbfea2a0296cddb6f2c4374e1eb05665303b9513/src/sync/client.ts#L147-L155) はHTTP状態より先にHTMLだけで失効扱いし、通常障害でも副本を消去する。TASK-110・116の既存の認証拒否時失効は維持。症状は同じ副本の読取・消去境界なので同梱。
- 受入：壊れた副本は表示せず、有効な副本として読み返さない。認証済みの正常取得と許可済み端末で復旧可能にし、既定OFFや解除済みの端末で自動作成しない。正常な副本はHTML形式の502・503・413で消去・上書きせず、413では容量エラーを返す。401・403・確認済み認証転送での即時非表示・失効は維持。HTMLだけで認証成功とは扱わず、ログイン応答を見分ける既存経路と証拠を設計固定時に照合する。世代・版・タブ間排他の契約は変えない。
- 対象試験：壊れたJSON・日時・業務データと正規の認証済み再取得、未許可端末、HTML 502/503/413と認証拒否を対照。解除後の遅延応答が復活させない既存試験を確認。隔離Webの合成Storage／HTTPのみ。独立実装レビュー要（副本と認証・消去・復旧の境界）。
- 確認は変更と直接影響を中心に15分目安、1回50分上限。Projectの必須検査は維持、通常全件巡回は別扱い。合成データのみ。起票時点で独立設計レビュー・READY化・製品変更・実装試験・Main統合・配備は行わない。
