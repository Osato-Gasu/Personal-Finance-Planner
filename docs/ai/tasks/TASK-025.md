---
schema: 1
id: TASK-025
title: overlay検査の安全項目4件の誤診断を解消する
kind: fix
status: DONE
mode: strict
risk: normal
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-025
touches_paths: ["docs/ai/PROJECT.md", "docs/ai/tasks/TASK-025.md", "docs/ai/reports/TASK-025/**"]
verification: PASS
runtime: NOT_REQUIRED
ci: FAIL
next_action: なし。対象検査は合格、非必須CIの旧HTML鮮度失敗は既存の別件
shared:
---

## 着手条件

- 採番前にGitHub Main、fetch後のSHA、作業領域・worktree、ローカル・リモート枝、PR一覧、MainのTASK正本を照合。基準は `9399e79fc5d08b23b0da529e522598373ee09261`。作業領域はクリーン、末尾は024、進行中の重複なし。TASK-022の旧HTML退役や既存検査の整理とは別の作業。
- PROJECT.mdの新規ローカル経路を使用。参照は `Osato-Gasu/ai-dev-workflow` の `ed43e24f4381e0fa345ef65d799c033481c9fb2d` にあるAGENTS.mdとRULES.mdを同一Gitツリーで照合。直接適用、Shared claim、DEV-06の予約は対象外。
- 本人が実装方式を「単独」と指定。同一ローカルCodex担当・セッションが進行、実装・修正、ローカル検証を行う。本人の依頼により新規TASK作成、実装・修正・試験、作業枝push、PR作成、必須確認後のMain統合、統合後確認、専有資源の片付けと完了記録を許可。独立レビュー担当は読取専用で、push・統合は単独担当のみが行う。
- 独立実装レビューは必須。製品の不変条件を列挙する文書なので、進行・実装に関与しない別担当が、試験済み候補SHAと証拠を照合する。範囲は既存4項目の意味、各英語ラベルの対応と配置、検査・ハッシュの維持、許可パス、基準との検証比較。判定に影響する変更があれば再検証・再レビューする。

## Requirements

- PROJECT.md「製品不変条件」の1〜4に、それぞれ対応する短い英語ラベルを添える。既存の本文は維持し、検査用の語句を別の場所に置かない。変更は該当4行、新規TASK、当TASKの証跡に限る。

## Acceptance

- 同じ環境で基準・候補を比較し、Windows PowerShell 5.1／PowerShell 7の両方でoverlayと呼出元の統制検査を実行。既存4件の誤診断だけを解消し、新規失敗がないことを確認。既存の別の失敗は工程名と理由を区別し、未到達は合格にしない。
- 両PowerShellでTASK-024の専用回帰62件、`git diff --check`、許可範囲、製品とroot HTMLの同一性を確認。候補SHAで独立レビューを受け、統合後にMainの実ツリーで同じ確認を行う。自動CIの実結果を記録する。

## 対象外

検査スクリプト、CI設定・保護、製品・計算・制度ルール・保存・root HTML、旧HTML、SharedSync、TASK-021/022の固定経路とTASK-024の完了記録。最新版バッジでの試用、製品の起動・実機操作、手動CI、公開、本番データ・OS設定変更は行わない。

## 完了

試験済み候補 `8eee3035cbffec963ea6580c5e35cc57fed981d2` は独立レビューでPASS。[PR #5](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/5) でMain `51746b9171c122873565f26abe047194f068b697` に統合した。両PowerShellでoverlay・統制検査が通り、4件の誤診断が解消。専用回帰62件、差分、製品とroot HTMLの同一性を統合後の実ツリーで再確認した。[検証・統合記録](../reports/TASK-025/REPORT.md) に実行結果、残課題と自動CIの到達点を記録した。
