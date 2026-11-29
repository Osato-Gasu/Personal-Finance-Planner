---
schema: 1
id: TASK-029
title: TASK-028後の手動CI実測
kind: chore
status: DONE
mode: direct
risk: low
owner: ローカルCodex（単独・進行）
branch: local/TASK-029
touches_paths: ["docs/ai/tasks/TASK-029.md", "docs/ai/reports/TASK-029/**"]
verification: PASS
runtime: NOT_REQUIRED
ci: FAIL
next_action: 実測・記録は完了。CI終了コードの修正は別TASK候補
shared:
---

## 着手条件

- GitHub Mainと取得SHAは `ce7586005d866c3ec60e1c7f7257e961b2de867b`。同一SHAのAGENTS・PROJECT・TASK・履歴BACKLOG、ローカル／リモート枝、worktree、PR、Actions履歴を照合。同一作業の枝・PR・稼働中の実行および同一SHAの適格な実行は確認されなかった。TASK-028はDONEのまま。PR #13 / #14、レビュー済み候補 `2ea0d368277ee9da0b8ce4a21d3e80ef1a9c6a03`、[比較報告](../reports/TASK-028/REPORT.md) は比較資料のみで、ローカル結果をActions判定に流用しない。
- [PROJECTの新規ローカル経路](../PROJECT.md#ローカルcodexの新規開発) で本セッションが単独で担当。共通規定の最新Main `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` とProjectの固定参照 `ed43e24f4381e0fa345ef65d799c033481c9fb2d` は、それぞれ同一SHAのAGENTS.mdとRULES.mdを照合。最新は調査用で、固定参照の差し替え・直接適用・DEV-06予約・Shared claim・Cloudは行わない。
- 本人が本セッションに対象CIのMain指定での手動起動1回、検証と記録の作成・修正、専用枝push、通常PR作成、必須条件を満たしたMain統合、統合後確認、専有資源の片付けを明示許可。Main直push・強制push、他ワークフロー、製品・試験・CI定義・権限の変更、実SharedSync、公開・配布、本番データ変更・OS設定は対象外。
- 独立実装レビューは不要。既存の読み取り専用CIを実測し、差分は証拠と完了記録に限定する。高リスクパス、操作権限・適用経路、製品の不変条件は変更しない。修正が必要なら別TASKの範囲とレビュー要否を整理する。

## Requirements

- 対象は `.github/workflows/ci.yml` のみ。手動限定、読み取り権限、公開・配布・実同期・リポジトリ書込みがないことを確認する。直前のMain完全SHAと同じ `candidate_sha` を指定し、適格な既存実行がなければ最大1回だけ起動する。送信が不明でも重複起動せず、SHA不一致時は既存ガードの結果を記録する。

## Acceptance

- Actions実行ID・URL・checkout SHAと各検査を記録。成功・失敗・未到達・非該当を区別し、失敗時は最初の失敗step・終了情報・再現条件を保存する。自動再実行や修正はしない。
- 秘密・個人情報・実データ・個人パスを除いた証拠を保存。記録のみの候補の差分・参照を検証し、通常PRで統合する。GitHub Mainで記録と証拠リンクを確認し、実測SHAと記録統合SHAを区別する。製品手動ブラウザー試用は対象外で、Actionsのportable試験とは別。

## 完了

- Mainの `ce7586005d866c3ec60e1c7f7257e961b2de867b` を `ref=main`、同じ `candidate_sha` で1回手動起動。実際のcheckoutも同SHAで、SHAガードは成功。[Actions実行 46236946213](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46236946213) の判定は **FAIL**（再実行なし）。
- 最初の失敗は PowerShell 7 の旧SharedSync隔離契約。59件成功と出力したがstepの終了コードは1。PowerShell 7の現行初期確認は成功。PowerShell 5.1の検査、Node検査、root HTML鮮度、完了補助、portable試験は未到達。TASK-001専用ref検査は通常Mainのため非該当。
- `verification: PASS` は実測・証拠照合と文書候補確認の完了を示す。CIの合格とは別。[検証・完了報告](../reports/TASK-029/REPORT.md) にstep別判定、最小限の証拠、再現条件と別TASK候補を記録した。
