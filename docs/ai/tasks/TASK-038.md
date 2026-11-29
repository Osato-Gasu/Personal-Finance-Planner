---
schema: 1
id: TASK-038
title: TASK-037の保存分離・JSON復元をGovernance CIで確認して記録
kind: chore
status: DONE
mode: direct
risk: low
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-038
touches_paths: ["docs/ai/tasks/TASK-038.md"]
verification: PASS
runtime: NOT_REQUIRED
ci: PASS
next_action: なし
shared:
---

## 着手条件

- GitHub Mainと取得SHAは `d21e9b26582722ec800cbac0e9fa5e74e1ef9d75` で一致（`git ls-remote origin refs/heads/main`）。最新MainのAGENTS・PROJECT・TASK-037（`status: DONE`、`ci: NOT_REQUESTED`）、作業状態、worktree、ローカル／リモート枝、PR、Actionsを照合し、同一作業の登録・稼働・PR・適格な既存実行がないためTASK-038を採番した。headが `d053192`・`785c0da`・`3a38ded` の既存実行は対象SHAが一致しないため再利用しない。
- [ローカルCodexの新規開発](../PROJECT.md#ローカルcodexの新規開発)の単独方式。[版の確認と再開・引継ぎ](../PROJECT.md#版の確認と再開・引継ぎ)を適用。共通参照は `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` のAGENTS.mdとRULES.mdを参照のみ。直接適用・Shared claim・Cloudは使用しない。
- 対象は最新Main（保存分離・回帰試験・CI定義を含む）。TASK-037の実装統合は [PR #26](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/26) の `17be2c82301c8a0b95a791c71f440a8792ef89c5`、試験済み候補 `1a1b27f9aa3f3998b0d717c1bcac08572cc310cb`。Windows Edge／Chromeのローカルportableと隔離Edgeでの実JSON操作はTASK-037の記録どおり済みで、今回のブラウザー試用のやり直しは不要。
- **単独実装。独立実装レビュー不要。** 既存CIの実行と証拠の記録だけで、製品・試験・CI定義は変更しない。修正が必要になった場合は本TASKに混ぜず、別TASKとしてレビュー要否を判断する。
- ユーザー許可（渡し文の時点で有効）: 対象内の読み取り、既存CIの手動起動1回、記録の作成・専用枝push・通常PR・必須条件後のMain統合・統合後確認・片付け。製品・試験・CI定義・権限・OS設定の変更、公開、実プロファイル・実データ操作は対象外。TASK-036の旧記録とTASK-037のDONEは変更しない。

## Requirements

- 適格な既存実行がなければ、その時のMain `d21e9b26582722ec800cbac0e9fa5e74e1ef9d75` に既存のGovernance CIを1回だけ手動起動する。同一SHA・同一ワークフローの適格な既存実行があれば再利用し、追加起動しない。
- candidate_sha・実行head・checkoutの完全SHA一致を確認する。対象が一致しなければ合格に数えない。
- 実行ログで、最後のEdge `file://` portableまで到達したこと、TASK-037の保存分離・復元の追加ケースが実際に走ったことを確認する。最初の失敗・未到達・非該当を区別し、ローカルや別SHAの結果で補わない。
- FAILでも原因を切り分けて記録する。修正はせず、事実と次の一手だけを残す。
- 実行・ジョブリンク、対象SHA、結果を本TASK記録に保存し、文書だけの通常PRでMainに統合する。記録がMainから辿れることを確認した後、今回の専用作業領域だけを片付ける。記録PRへの再dispatchはしない。

## Acceptance

- 対象Mainの実行1回のリンク・SHA・結果が本TASKに記録されていること。
- 記録は文書だけの通常PRでMainに統合され、Mainから辿れること。

## 完了

- 対象Main `d21e9b26582722ec800cbac0e9fa5e74e1ef9d75` に既存の適格な実行がないことを確認したため、Governance CIを1回だけ手動起動した（event `workflow_dispatch`、candidate_sha = 対象SHA）。
- [実行 46255224170](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46255224170)・[ジョブ governance（141322209635）](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46255224170/job/141322209635) は **success**（7m44s）。candidate_sha・実行head・checkoutの完全SHA一致を、`Exact candidate SHA guard` stepの成功とAPIの `headSha` で確認。対象が一致しないものは合格に数えていない。
- 最終step `Test standalone file build` に到達し成功。ログに `TASK-037 file handoff and real-download restore passed: channel=msedge, browser=158.0.4370.33, backup-sha256=5d84dbace9e88102a9abd35c3e36b03f9e0a8c69db0599fb4a92aee625e05b83, automatic-backup-sha256=4c3256306b9de3bf176d64cf0312263380570b06c8fe147868a4df98184700e3.` と `Portable file:// browser test passed: channel=msedge, checks=..., routes=6, ..., runtimeRequests=0, consoleErrors=0, pageErrors=0.` を確認し、TASK-037の保存分離・明示復元（実ダウンロードの往復）の追加ケースが実際に走ったことを実行ログで検証した。
- 区別の記録: 最初の失敗なし、未到達なし。chromeは本実行では非該当（`test:portable` は `msedge`→`chrome` の順に最初に起動できたチャンネル1つで走る設計で、windows-latestではmsedgeが起動）。chrome両チャンネルの結果はTASK-037の記録にあるWindows実機の検証を変更せず参照のみ。他のSHAやローカルの結果で補っていない。
- 警告: `actions/setup-node@v5` 内部のpunycode・`url.parse()` のdeprecation警告のみで、製品試験由来の警告は確認していない（Node.js 20警告なし）。FAILのための原因切り分け・修正は発生せず、製品・試験・CI定義は無変更。
- 本TASK記録（本ファイルのみ）を文書だけの通常PR [#28](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/28) でMainに統合する。統合後、Mainから記録が辿れることを確認し、今回の専用作業領域（`local/TASK-038` のローカル枝）だけを片付ける。リモートの作業枝は既存のTASKの前例どおり保持する。記録PRへの再dispatchとブラウザー試用のやり直しはしない。
