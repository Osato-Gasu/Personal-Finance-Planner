---
schema: 1
id: TASK-030
title: SharedSync隔離契約の成功をCI stepの成功として返す
kind: fix
status: ACTIVE
mode: strict
risk: normal
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-030
touches_paths: ["tools/test-shared-sync-contract.ps1", "tools/test-shared-sync-step-exit.ps1", "docs/ai/tasks/TASK-030.md", "docs/ai/reports/TASK-030/**"]
verification: NOT_RUN
runtime: NOT_REQUIRED
ci: NOT_REQUESTED
next_action: 基準の再現、候補の検証と独立レビュー
shared:
---

## 着手条件

- GitHub Main・取得SHAは `5762b7a40e02268f713839c7601a16e659e2e633` で一致。同一SHAのAGENTS・PROJECT・TASK、担当、クリーンな作業状態、worktree、ローカルとリモートの枝、開いているPRとIssueを照合。同一作業の着手・担当・PRはなし。旧TASKは対象外。TASK-029の[報告](../reports/TASK-029/REPORT.md)と[実測run](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46236946213)（`ce7586005d866c3ec60e1c7f7257e961b2de867b`）は比較用。
- [新規ローカル経路](../PROJECT.md#ローカルcodexの新規開発)で本セッションが単独実装・進行を担当。共通規定の固定参照 `ed43e24f4381e0fa345ef65d799c033481c9fb2d` と調査用最新Main `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` の各AGENTS.md・RULES.mdを照合。参照版は変えず、共通規定の直接適用・DEV-06予約・Shared claim・Cloudは使用しない。
- 本人が本セッションに、専用作業領域での実装・修正と隔離試験、専用枝push、通常PR、必要条件を満たした後の統合、統合後確認、証跡保存・専有資源の整理・完了記録を許可。統合後の正確なMain SHAに適格な同一workflow実行がなければ手動起動は最大1回。旧run再実行・公開・本番データ・OS設定変更・直pushや強制pushは対象外。
- 独立実装レビューは必須。CIの成功・失敗を判定する変更なので、進行・実装に関わっていない読み取り専用の別担当が、試験済み候補SHA、実際の負例の失敗証拠、旧隔離契約・workflow不変を照合する。レビュー担当は修正・push・統合しない。判定に影響する変更後は再試験・再レビュー。

## Requirements

- GitHub Actions標準shellの前後処理で、期待どおり拒否する子の非ゼロを親stepの失敗としない。呼び出し側の一律成功化や `continue-on-error` は不可。
- テストスクリプト・回帰試験・記録だけに限定。CI定義（起動条件、SHAガード、権限、検査順）、旧SharedSyncの制約・固定lock・実同期・製品・起動・root HTMLは変更しない。別範囲の変更が必要ならその工程だけ止める。

## Acceptance

- Windows PowerShell 5.1とPowerShell 7の実ホストで、基準と候補を標準shell相当で比較し、既存59件を維持して候補親stepは0。基準で再現できない条件は未確認として記録する。
- 隔離fixtureから既存の本物のアサーション違反を起こし、親stepが非ゼロと診断を返す。後片付けと許可外ファイルの不変、Project merge_check、該当回帰、root HTMLのバイト一致と鮮度を確認する。
- 同じ試験済み候補の独立実装レビュー後に通常PRで統合し、統合の実ツリーで両ホストの回帰を確認する。手動CIはheadとcandidate_shaを照合し、送信不明・失敗でも重複起動しない。両SharedSync stepと後続を確認し、最初の失敗と未到達を記録する。
- 製品・起動変更なし。「最新版」「レビュー候補」「Main」のブラウザー試用は非該当。既存CIのportable自動検査は別扱い。
