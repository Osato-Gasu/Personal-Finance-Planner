---
schema: 1
id: TASK-027
title: 現行の初期確認と旧SharedSyncの契約を分ける
kind: fix
status: ACTIVE
mode: strict
risk: normal
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-027
touches_paths: ["tools/test-shared2-bootstrap-smoke.ps1", "tools/test-shared-sync-contract.ps1", "docs/ai/tasks/TASK-027.md", "docs/ai/reports/TASK-027/**"]
verification: NOT_RUN
runtime: NOT_REQUIRED
ci: NOT_REQUESTED
next_action: 基準の再現、隔離試験、試験済み候補の独立レビュー
shared:
---

## 着手条件

- 基準Mainは `c8566acf2064417d4c5f51cea1b4e0f36cf2c213`。GitHubの最新Mainとfetch後のSHAが一致。TASK・履歴BACKLOG、ローカル状態・worktree・稼働、ローカル／リモート枝とPRを照合した。末尾はDONEのTASK-026、PR #1–10は統合済み、重複する着手・枝・PRはない。
- PROJECT.mdの新規ローカル経路を使用。共通規定の最新Main `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` とProject固定参照 `ed43e24f4381e0fa345ef65d799c033481c9fb2d` で、それぞれ同じSHAのAGENTS.md／RULES.mdを参照した。最新版は調査用で、適用経路・参照版を変更しない。Shared claim・DEV-06予約・Cloudは使わない。
- 本人指定の新規ローカルCodexセッションが単独実装と進行を担当。明示許可済みの操作は、本TASKのローカル実装・修正・隔離試験と確認プロセス起動、専用枝へのpush、通常PR作成、必須条件と承認を満たしてのMain統合、統合後の確認、証拠・完了記録、所有を確認した専有資源の片付け。Main直push・強制push・保護変更はしない。
- 独立実装レビューは必須。現行の初期確認と旧SharedSyncの拒否境界に触れるため、進行・実装から独立した読み取り専用の担当が、試験済み候補SHA、正常・拒否・無変更の証拠、およびadapterの既定呼出しを照合する。レビュー担当は実装・修正・push・統合しない。判定に影響する変更後は再試験・再レビュー。

## Requirements

- 現行初期確認は固定lock `4.0.0-rc.2` をTASK-026と同じ正規バリデータで判定し、現在の開発入口と製品不変条件の実質も確認する。
- 旧SharedSyncの隔離契約ではリリース版制約、環境指定3項目の全揃い・正規identity・lock一致、環境なしの旧fixture、lock-only書込み、拒否時無変更を維持する。
- 現行のローカル入口は `pwsh -NoProfile -File tools/test-shared2-bootstrap-smoke.ps1 -LocalBootstrap`。引数なしはadapterと互換の旧契約で、現行prereleaseの無引数呼出しは引き続き拒否する。引数なしのCIとadapterコマンドは本TASKで切り替えない。
- 変更は対象検査、隔離fixture、本TASK記録に限る。固定lock、正規バリデータ、SharedSyncのapply・adapter・実同期、CI設定／手動CI、旧TASK-001/020境界、旧履歴、製品・保存形式・root HTML、公開・本番データ・OS設定は対象外。

## Acceptance

- Windows PowerShell 5.1とPowerShell 7で実際の子ホストを記録し、基準・候補・統合Mainを比較する。基準ではexact env失敗の子診断と旧見出し・不変条件の独立した依存を採取する。
- 現行初期確認と旧SharedSyncの合格を別々に示す。誤repository、旧schema、不正版、不正／ゼロSHA、環境値の部分指定／不一致、対象外ファイルの書込みと、現行の入口・不変条件の欠落を拒否する対照を確認する。
- TASK-026の統制契約、Projectのmerge_check、基準からの差分検査、root HTMLのバイト一致と鮮度を確認する。既存FAIL・未実行を分けて記録する。同一の試験済みSHAを独立レビュー後に通常PRで統合し、Main実ツリーで再確認して証拠・完了を記録する。
- 製品差分なしのため「最新版」「レビュー候補」「Main」のブラウザー試用は対象外。CIは手動実行せずPASSにしない。
