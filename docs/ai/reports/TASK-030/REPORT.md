# TASK-030 SharedSync隔離契約の終了コード

[本TASK](../../tasks/TASK-030.md) の対象はテストスイートの成否と子プロセスの終了コードの分離。ワークフロー・旧同期契約・製品は変更していない。

## 選択肢と採った案

- 採用は、既存の全アサーションと `finally` を正常に通過した時だけ、テストスイート自身が `exit 0` を返す案。子の終了コードは従来どおり各アサーションが読む。失敗の `throw` は捕捉せず、後片付けを経て親stepの非ゼロと診断になる。
- 子の呼び出しごとに終了コードの状態を保存・復元する案は、PowerShellのスコープや全呼び出し経路まで変更する必要があり、今回の出口だけの変更より広い。CI側の成功化・`continue-on-error` は真の試験失敗まで隠すため対象外。

## 因果とローカル検証

基準 `5762b7a40e02268f713839c7601a16e659e2e633`。旧[実測run 46236946213](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46236946213)（`ce7586005d866c3ec60e1c7f7257e961b2de867b`）のPS7 stepは59件通過後にexit 1で、PS5.1には未到達だった。旧実測SHAと基準の対象スクリプト・workflowは同じ。旧runの再実行はしていない。

[Actions runner v2.338.2の組み込みshell](https://github.com/actions/runner/blob/v2.338.2/src/Runner.Worker/Handlers/ScriptHandlerHelpers.cs) に合わせ、実ホストを `-Command` で起動し、下記の一時stepファイルをドットソースした。最後の旧bootstrap拒否は既存の正しい負例だが、基準では子の非ゼロが `$LASTEXITCODE` に残り、step末尾まで伝わる。

```powershell
$ErrorActionPreference = 'stop'
./tools/test-shared-sync-contract.ps1
if ((Test-Path -LiteralPath variable:\LASTEXITCODE)) { exit $LASTEXITCODE }
```

| 観測 | PowerShell 7.7.0 | Windows PowerShell 5.1.22621.6133 |
| --- | --- | --- |
| 基準の実ツリー、標準shell相当 | 59件通過、exit 1 | 59件通過、exit 1 |
| 試験済み候補の実ツリー、同条件 | 59件通過、exit 0 | 59件通過、exit 0 |
| 候補の回帰スクリプト、正常ケース | 59件通過、exit 0 | 59件通過、exit 0 |
| 候補の回帰スクリプト、ロック専用書き込みの違反 | 既存の診断、exit 1 | 既存の診断、exit 1 |
| 統合Main実ツリーの回帰 | 正常0・負例1、掃除と不変確認 | 正常0・負例1、掃除と不変確認 |

候補 `0f686fca5cc60a8aedbd41c73c03fc85f34bd6a2`（tree `c7e85e29496b608426f2ff7174310a72d032b278`）を固定して試験。各ホストで [回帰スクリプト](../../../../tools/test-shared-sync-step-exit.ps1) を `-NoProfile -File` で実行した。負例は隔離したプロジェクトコピーのapplyフックだけに追記し、正しいlock更新の後に生成先fixtureの既存 `keep.txt` を変更する。元のハッシュ比較アサーションが `SharedSync contract test failed: apply changes only the exact lock file` を出し、親は1。59件の成功マーカーは出ない。正例・負例の双方で一時fixtureが残らず、呼出し元の隔離プロジェクトの全ファイルハッシュと無関係なtemp sentinelが不変。既存の59件のアサーションと拒否対照、cleanup本体は無変更。

候補の `npm ci`（Node.js 24.19.0／npm 11.17.0）、Project merge_check（typecheck、lint、format:check、test 27ファイル603件、verify:launcher、基準との差分チェック）はPASS。両ホストで統制バリデータ、統制契約31件、現行smokeの `-LocalBootstrap`、既存のCI bootstrap回帰もPASS。root HTMLは基準・候補・統合実ツリーで同じSHA-256 `ff3d3e43b2595d335bf79e5aed476cd2f519fcf46d9b0d83a0482c293b3c6b56`、鮮度は316608 bytesでPASS。差分はTASK、対象テスト末尾の成功返却、回帰スクリプトのみ。workflow（手動トリガー・SHAガード・権限・検査順）、旧smoke・adapter・apply、固定lock、製品・起動は差分なし。

## レビューとMain統合

第1回独立実装レビューは **APPROVED**。進行・実装に関与していないローカルの別担当が読み取りのみで、上記候補SHA/tree、両ホストの正負の試験証拠、終了経路と後片付け、旧契約・workflow・固定lock・製品の不変を照合。必須指摘・緩和なし。手動CIと統合後実測はレビューの判定外。

[実装PR #16](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/16) を通常マージ。適用される必須チェック・正式承認はなかった。統合SHA `3a38dedb9c045f429c7cf3d2c27a998fe617dcee` の2親が基準とレビュー済み候補で、treeが候補と一致。GitHubから取得した実ツリーで再確認。完了記録のみの統合は別SHAで、後述のActionsは実装統合SHAを対象とする。

## GitHub Actions実測

[Actions実行 46239056382](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46239056382) は **PASS**（`workflow_dispatch`、attempt 1）。実装統合SHAへの適格な既存実行は0件で、2026-11-29 07:40:17 UTCに `ref=main`、`candidate_sha=3a38dedb9c045f429c7cf3d2c27a998fe617dcee` で1回だけ送信した。APIの `head_sha`、checkoutログのSHA、SHAガードの `CANDIDATE_SHA` がすべて一致し、ガードは成功。[governance job](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46239056382/job/141271500061) は07:48:50 UTC終了。runner 2.338.2、イメージ `windows-2025-vs2026`。旧runを含め、再実行・再送信なし。

| step | 判定 |
| --- | --- |
| 1–3 セットアップ・checkout・候補SHAガード | PASS |
| 4 TASK-001専用ref | 非該当。通常のMain実行 |
| 5–7 PS7 統制検査と現行smoke | PASS |
| 8 PS7 SharedSync隔離契約 | PASS、7.6.10で59件 |
| 9–11 PS5.1 統制検査と現行smoke | PASS |
| 12 PS5.1 SharedSync隔離契約 | PASS、5.1.26100.33822で59件 |
| 13–24 Nodeセットアップ、インストール、typecheck、lint、format、全体試験、固定2026ルール・NISA・iDeCo・概要、build、root HTML鮮度 | PASS |
| 25–26 完了補助の隔離試験 PS7／PS5.1 | PASS |
| 27 最後のportable自動試験 | PASS、Edgeの `file://` |
| 53–55 ランナー後処理 | PASS |

失敗・未到達なし。実行メタデータ、全stepの判定、両ホストの出力抜粋は [試験証跡](verification.txt) に保存した。

## 対象外と整理

製品・起動差分がないため「最新版」「レビュー候補」「Main」のブラウザー試用はいずれも非該当。Actionsの既存portable自動試験は上記のとおり別扱い。Cloudセッション、Shared claim、実SharedSync、公開・配布、OS設定変更は行っていない。証跡・完了記録のMain統合確認後、合流済みSHAと所有・実パスを確認した本TASK専用の枝、worktree、試験用一時資源だけを整理する。元のローカルMainと他TASKの資源は変更しない。
