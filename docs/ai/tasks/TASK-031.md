---
schema: 1
id: TASK-031
title: 手動CIでSharedSyncの終了コード回帰を検査する
kind: fix
status: DONE
mode: strict
risk: high
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-031
touches_paths: [".github/workflows/ci.yml", "docs/ai/tasks/TASK-031.md", "docs/ai/reports/TASK-031/**"]
verification: PASS
runtime: NOT_REQUIRED
ci: PASS
next_action: なし。独立レビュー・通常PR統合・統合後の手動CIを確認
shared:
---

## 着手条件

- GitHub Mainと取得SHAは `910e45d6da0a84f69ce0056bb28243c3f245dab1` で一致。最新MainのAGENTS・PROJECT・TASK、担当、作業状態・worktree、ローカルとリモートの枝、開いているPR・Issueを照合。同一作業のTASK・枝・PR・担当はなく、TASK-031を採番した。TASK-029/030は完了済みで変更・再開しない。
- [新規ローカル経路](../PROJECT.md#ローカルcodexの新規開発)を適用し、本セッションが進行・単独実装・修正・ローカル検証を担当。共通規定のAGENTS.md・RULES.mdは `ed43e24f4381e0fa345ef65d799c033481c9fb2d` を参照のみ。直接適用・DEV-06予約・Shared claimは行わない。
- 本人が上記担当に、実装・修正、隔離試験、専用枝push、通常PR、同一候補の必須試験と独立レビュー通過後のMain統合、統合後確認、証拠保存・専用資源の片付け・完了記録を許可。実装統合後の正確なMain SHAに適格な同一workflow実行がなければ手動起動は最大1回。失敗・送信不明でも再発火しない。別途必須の承認は維持し、Shared実同期、Cloud、公開、実データ・OS設定変更、直push・強制pushは行わない。
- **独立実装レビュー必須。** Project高リスク範囲 `.github/**` を変更する。進行・実装と別の読み取り専用担当が試験済み候補SHA、PS7と5.1の呼び出し、真の失敗の伝播と後片付け、手動起動・SHAガード・checkout・読み取り権限・TASK-001条件・後続検査不変を照合する。判定に影響する変更は再試験・再レビュー。

## Requirements

- 手動CIの両PowerShellで既存の `tools/test-shared-sync-step-exit.ps1` を実行する。既存の正例が同じホストで同じ59件を実行し、真の失敗が親stepに伝わる場合、直呼びを置き換え二重実行を避ける。同等性がなければ直呼びを維持し、最小の追加に留める。
- [TASK-030の報告](../reports/TASK-030/REPORT.md)、[実装 #16](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/16)、[完了記録 #17](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/17)、[実測 run 46239056382](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46239056382) を根拠とする。旧契約・ハーネス・固定lock・製品・起動・root HTML・旧TASKは変更しない。
- 手動起動のみ、候補SHAガード、checkout、contents: read、TASK-001専用ref条件、その他のstepと順序を保つ。試験を弱めたり失敗を成功扱いにしたりしない。

## Acceptance

- PowerShell 7とWindows PowerShell 5.1の実ホストで、正常の59件とexit 0、隔離fixtureの実アサーション違反と非ゼロ、fixture外不変・後片付けを確認。
- 未改変ハーネスに隔離コピーから真の違反を検出させ、Actions標準shell相当でハーネス自体の失敗が非ゼロになり、次の検査に進まないことを両ホストで確認。
- Project merge_checkとroot HTML同一性・鮮度を確認。試験済み候補の独立レビュー後に通常PRで統合し、実装統合Main SHA、candidate_sha、実行head・checkout、両ホストと最後のportableまでを照合する。最初の失敗と未到達は区別する。
- 製品・起動差分なし。「最新版」「レビュー候補」「Main」のブラウザー試用は非該当。既存のportable自動試験は維持する。

## 完了

- 試験・レビュー済み候補 `6b0cf86fa8d1bfc4f4a21fc50b2acad8800a650d` を [実装PR #18](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/18) からMain `785c0dab6d56253eb0e23e76364969c15f00d81c` に通常マージした。独立レビューはAPPROVED。両ホストの正常59件、内側負例と外側負例の終了コード、後続到達制御と掃除、Project merge_check、root HTML同一性・鮮度はPASS。
- [Actions実行 46241531299](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46241531299) は対象の実装統合SHAで1回の起動。candidate_sha・head・checkoutは一致し、両SharedSync stepと最後のportableまでPASS。失敗・未到達なし（TASK-001専用refのみ非該当）。記録だけのSHAは起動しない。
- [報告](../reports/TASK-031/REPORT.md) と [試験証跡](../reports/TASK-031/verification.txt) に保存。製品のブラウザー試用は非該当。
