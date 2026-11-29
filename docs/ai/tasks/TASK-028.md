---
schema: 1
id: TASK-028
title: 手動CIの初期確認を現行モードで呼ぶ
kind: fix
status: DONE
mode: strict
risk: high
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-028
touches_paths: [".github/workflows/ci.yml", "tools/test-ci-bootstrap-contract.ps1", "docs/ai/tasks/TASK-028.md", "docs/ai/reports/TASK-028/**"]
verification: PASS
runtime: NOT_REQUIRED
ci: NOT_REQUESTED
next_action: なし。実装・独立レビュー・Main統合と統合後確認を完了
shared:
---

## 着手条件

- GitHub Mainとfetchが `5d4997b471d36455fcbb4e622d23ab793e9df538` で一致。最新MainのAGENTS・PROJECT・TASK・履歴BACKLOG、リモート／ローカル枝、worktree、ローカル稼働とPRを照合。末尾TASK-027はDONE、PR #1–12は統合済みで、同一作業の着手・候補・PRなし。TASK-027とPR #11/#12の結果は比較資料のみで、新候補のPASSには使わない。
- PROJECT.mdの新規ローカル経路で単独実装。共通規定の最新Main `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` とProjectの固定参照 `ed43e24f4381e0fa345ef65d799c033481c9fb2d` について、それぞれ同一SHAのAGENTS.mdとRULES.mdを参照。最新Mainは調査用。直接適用・参照版変更・DEV-06予約・Shared claim・Cloudは行わない。
- 本人がこの新規ローカルセッションに、専用枝・worktree内の実装と修正、隔離試験と必要なローカルプロセス起動を許可。同じ担当が進行役として専用枝push、通常PR作成、必須条件を満たしたMain統合、統合後確認、証拠・完了記録、所有確認済みの専有資源の片付けを行う。Main直push・強制push・GitHub保護変更・公開・本番データ変更・OS設定変更は対象外。
- 独立実装レビューは必須。Projectの高リスク範囲 `.github/**` に触れるため、進行・実装に関わらない読み取り専用の別担当に、試験済み候補SHA、両PowerShellの呼び出し、手動起動・候補SHA照合・権限・検査順の維持、旧SharedSyncへの変更なしを確認してもらう。レビュー担当は修正・push・統合しない。判定に影響する変更後は再試験・再レビュー。

## Requirements

- `.github/workflows/ci.yml` のPowerShell 7とWindows PowerShell 5.1の初期確認だけを `test-shared2-bootstrap-smoke.ps1 -LocalBootstrap` に明示接続する。現行lock `4.0.0-rc.2` を既存の正規バリデータで確認し、次のSharedSync契約へ進める。
- 手動起動のみ、必須 `candidate_sha`、checkout、`contents: read`、TASK-001専用refの条件、他の検査・順序・厳しさは変えない。
- 固定lock、正規バリデータ、旧SharedSyncの無引数smoke・adapter・apply、製品・root HTML・起動入口、旧TASK-001/020の境界検査と旧記録は無変更。実同期・手動CI・Cloud・製品ブラウザー試用は実施しない。

## Acceptance

- 両PowerShell実ホストで同じ実lockに対する基準CI stepの拒否、候補CI stepの成功と次の契約の実行を確認する。追加の狭い回帰検査は片方だけスイッチを外した二つの対照を拒否する。既存SHAガードは空・不正・ゼロ・不一致を検査前に拒否することを確認する。
- 旧契約は、リリース版で正確な3環境変数または3つともなしが成功し、一部・不一致・prereleaseは無変更で拒否する。実lockの無引数呼び出しの拒否は維持する。
- 両ホストで現行初期確認、旧同期契約、統制契約、TASK形式、Projectのmerge_check・diff・root HTMLの鮮度とバイト一致を検証し、新規FAILを区別する。試験済み候補を独立レビュー後に通常PRで統合し、Mainの実ツリーで2stepと関連ローカル検査を再確認して証拠を残す。
- 手動CIは未実行として扱う。「最新版」「レビュー候補」「Main」の製品ブラウザー試用は製品差分なしのため対象外。別途必須のCIや正式承認が判明した場合は、その工程だけ保留する。

## 完了

試験・読み取り専用の独立実装レビュー済み候補 `2ea0d368277ee9da0b8ce4a21d3e80ef1a9c6a03` を [実装PR #13](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/13) でMain `4b19adeaf8bbdf256e06c0d6c50589c0d9d16db0` に通常統合した。Main実ツリーのWindows PowerShell 5.1／7で両stepが現行lockを受理し、旧SharedSync契約59件、統制契約31件、TASK形式62件、SHAガードと対照、新回帰検査、Project merge_check、root HTMLの鮮度・バイト一致を再確認した。手動CIは未実行。固定lock・旧同期入口・製品は無変更。[検証・レビュー・統合記録](../reports/TASK-028/REPORT.md) に証拠を保存した。
