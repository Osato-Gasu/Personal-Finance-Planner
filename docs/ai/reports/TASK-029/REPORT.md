# TASK-029 手動CI実測・完了報告

[TASK-029](../../tasks/TASK-029.md) の実測と記録は完了。CIは **FAIL**。TASK-028の状態・証拠は変更しない。

## 選択と実行

- 選択肢は、同じMain SHA・同じworkflowの適格な実行を照合する、または存在しなければ1回だけ起動する、の二つ。直前の履歴に適格な実行がなかったため1回だけ起動。旧SHA・別ref・ローカル実測での代用はしなかった。
- [対象のCI定義](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/ce7586005d866c3ec60e1c7f7257e961b2de867b/.github/workflows/ci.yml) は `workflow_dispatch` のみ、`contents: read`。公開・配布・実SharedSync・リポジトリ書込みのstepはない。fixtureの変更・ビルド・portableのランチャー生成はランナー内、npmキャッシュはActionsの補助処理。
- 2026-11-29 07:12:47 UTCに送信。直前のGitHub Main、指定した `candidate_sha`、Actionsの `head_sha`、checkout stepの `git log -1 --format=%H` はすべて `ce7586005d866c3ec60e1c7f7257e961b2de867b`。実行入力は `ref=main`。再発火・再実行なし。
- [Actions実行 46236946213](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46236946213) は `workflow_dispatch`、attempt 1、`completed / failure`。開始 07:12:48 UTC。[governance job 141264968391](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46236946213/job/141264968391) は 07:13:50 UTC 終了（UTC、同日）。`windows-latest` の実ログは Windows Server 2025（`windows-2025`）、Actions runner 2.338.2。

## step別の結果

| step | 判定 | 証拠・理由 |
| --- | --- | --- |
| 1–3 セットアップ、checkout、候補SHAガード | 成功 | checkout SHAと指定値が一致 |
| 4 TASK-001専用ref境界 | 非該当 | `refs/heads/main` の手動実行で、専用枝 `codex/task-001-shared-governance-adoption` もPRのhead refも該当しない |
| 5–7 PS7 統制バリデータ、統制契約、現行初期確認 | 成功 | 統制契約31件、`Current local bootstrap smoke passed.`（`-LocalBootstrap`） |
| 8 PS7 旧SharedSync隔離契約 | **失敗** | 子ホスト PowerShell 7.6.10。59件成功の出力後、step終了コード1 |
| 9–12 PS5.1 統制バリデータ、統制契約、現行初期確認、旧SharedSync隔離契約 | 未到達 | 最初の失敗以降のためスキップ |
| 13–19 Nodeセットアップ、`npm ci`、typecheck、lint、format:check、全体test、固定2026ルール | 未到達 | 同上 |
| 20–23 NISA、iDeCo、概要、build:app | 未到達 | 同上 |
| 24 root HTML鮮度（`--check`） | 未到達 | 同上 |
| 25–26 完了補助の隔離試験（PS7／5.1） | 未到達 | 同上 |
| 27 最後のportable `file://` 自動試験 | 未到達 | 同上 |

GitHub APIのstep状態とjobログを照合。checkoutの後処理とjob終了処理は成功したが、未到達の検査を補うものではない。製品の差分はなく、「最新版」「レビュー候補」「Main」の手動ブラウザー試用は非該当。Actionsのportable試験とは別で、ローカルの試験結果はActionsの判定に使っていない。

## 最初の失敗と再現条件

`Test SharedSync contract (PowerShell 7)`（step 8、07:13:38–07:13:48 UTC）。ログの必要箇所だけを抜粋した。

```text
SharedSync contract tests passed: 59 checks.
Process completed with exit code 1.
```

観測した条件は、上記SHA、GitHub-hosted Windows Server 2025、組み込み `shell: pwsh` からの `./tools/test-shared-sync-contract.ps1`。最後の子プロセスが意図した拒否（旧bootstrap・prerelease lock・環境指定なし）で非ゼロを返し、そのコードが親の `$LASTEXITCODE` に残ったまま、組み込みshellの末尾処理に拾われたと考えられる。これは実測ログとコードを照合した推定で、別Runによる再確認は行っていない。[最後の拒否対照と成功表示](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/ce7586005d866c3ec60e1c7f7257e961b2de867b/tools/test-shared-sync-contract.ps1#L195-L204)・[実測runner版のshell実装](https://github.com/actions/runner/blob/v2.338.2/src/Runner.Worker/Handlers/ScriptHandlerHelpers.cs)・[GitHubの終了コード仕様](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idstepsshell)

別TASK候補は、期待した子の非ゼロと親stepの成否の分離に限定する。PS7／5.1で、59件の正・負の隔離対照が通れば親は0、実際のアサーション違反なら非ゼロになることを組み込みshell相当で回帰確認する。実SharedSync、固定lock、製品、権限、検査項目・順序は維持する。CIの合否を変え得るため読み取り専用の独立実装レビューを必須とし、CI定義を触る場合も `.github/**` の高リスク対象として同じゲートを適用する。修正・再実行は本TASKでは行わない。

## 記録の統合範囲

差分は新TASKとこの報告のみ。通常PRで保存し、GitHub Main上の両記録と証拠リンクを照合する。記録を統合したコミットは実測SHAとは別で、記録コミットについてActionsを起動しない。統合確認後、所有・実パス・未保存差分と合流済みrefを確認できる専有資源だけを整理する。Shared claim・予約・Cloudセッションは使用しない。

文書候補は相互リンクと証拠への参照、GitHub APIの全27 stepとの一致、公開記録の情報範囲、差分の2ファイル限定を照合し、PS7／5.1の現行統制バリデータと `git diff --check` で確認した。文書候補のローカル検査は上記Actionsの結果とは別。
