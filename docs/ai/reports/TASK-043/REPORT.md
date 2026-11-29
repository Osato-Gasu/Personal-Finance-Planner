# TASK-043 対象SHA手動CI確認の証拠

[タスク](../../tasks/TASK-043.md) · 対象SHA `c14a4e6582c4153d591e09d3b99b541f6255559b`

## 対象と実行

- 対象はTASK-042のVite 8.2.6統合・完了記録反映後のMain `c14a4e6582c4153d591e09d3b99b541f6255559b`（[PR #33](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/33)・[PR #34](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/34)統合後）。TASK-042は`status: DONE`・`ci: NOT_REQUESTED`のまま本件では変更しない。
- 起動前の照合（2026-11-29 JST 22:01）: `git ls-remote origin refs/heads/main` = 対象SHAで一致。Governance CIの実行中・キューは各0件。API照会で対象SHAの同一ワークフロー実行は0件（head `d21e9b2` の成功実行46255224170は対象SHAが一致しないため再利用しない）。
- 既存のGovernance CIを1回だけ手動起動: event `workflow_dispatch`、入力 `candidate_sha = c14a4e6582c4153d591e09d3b99b541f6255559b`。
  - [実行 46265301161](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46265301161)（[ジョブ governance（141353828027）](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46265301161/job/141353828027)）
  - 開始 2026-11-29T13:01:53Z、終了 2026-11-29T13:03:00Z（約1分7秒）。**結論: failure**。
  - 対象SHAの実行は本件1件のみ（起動後のAPI再照会で確認）。

## 入力・実行head・checkoutの一致とSHAガード

- dispatch入力の`candidate_sha`、APIの`headSha`、対象SHAの3者が完全一致。`Exact candidate SHA guard` step（step 3）は**success**で、ランナー内の`git rev-parse HEAD`が`candidate_sha`と一致したことを示す。stepログには`CANDIDATE_SHA: c14a4e6582c4153d591e09d3b99b541f6255559b`を確認。
- checkout（step 2、`fetch-depth: 0`）はsuccess。checkout内容の一致はガードstepの実測（HEAD==candidate）で担保。

## Step結果（最初の失敗・未到達・非該当の区別）

| step | 結果 | 区別 |
| --- | --- | --- |
| 1 Set up job / 2 checkout@v5 | success | 到達・成功 |
| 3 Exact candidate SHA guard | success | 到達・成功（SHA一致） |
| 4 Validate TASK-001 candidate boundary | skipped | **非該当**（refがmainで、TASK-001枝条件に該当しない設計のskip） |
| 5 Validate governance (PS7) / 6 Test governance contract (PS7) | success | 到達・成功 |
| 7 Test Shared2 bootstrap smoke (PS7) | **failure** | **最初の失敗** |
| 8〜27（PS5.1系の統制検査、setup-node、npm ci、typecheck、lint、format:check、test、rules/nisa/ideco/overview、Build、root launcher鮮度、completion automation両版、Test standalone file build） | skipped | **未到達**（step 7失敗により未実施） |
| Post setup-node / Post checkout / Complete job | success | 後処理 |

- 両PowerShell: PS7の統制検査（governance validation・contract）は到達し成功。PS5.1の各検査は未到達。CIログ上のNode検査（setup-nodeの`.nvmrc`解決）・root HTML鮮度（`Verify committed root launcher freshness`）・最終step `Test standalone file build` の到達・結果は、いずれも**未到達**で結果を記録できない。
- portable（合成JSONの保存・復元、ネットワーク要求・エラー）: 未到達のためCIログは存在しない。別ブラウザーのローカル結果で補わない。

## 失敗の切り分け（修正はしない）

- 失敗メッセージ（step 7のログ）: `Shared 2 bootstrap smoke failed: current entry has an invalid section for new local route`（`tools/test-shared2-bootstrap-smoke.ps1` の`throw`。`##[error]Process completed with exit code 1.`）。
- 切り分け: この検査は`-LocalBootstrap`モードで`AGENTS.md`の入口経路を検査し、step 2の`docs/ai/PROJECT.md#`リンクが「ローカルCodexの新規開発」節へのアンカーであることを期待する。対象SHAの`AGENTS.md`は共通規定直接適用移行後の構成で、step 2のPROJECTリンクは[既存TASKとSharedの経路](docs/ai/PROJECT.md#既存taskとsharedの経路)へのアンカー `既存taskとsharedの経路`。検査はこのフラグメントに一意な見出しを仮に見つけるが、その見出しが期待の正規表現（ローカルCodex…新規）に合わず失敗する。期待に合う見出し `## ローカルCodexの新規開発` はPROJECT.mdに存在するが、現行AGENTS.mdのstep 2からはリンクされていない。
- 導入の特定: 最後の緑実行 `d21e9b2`（46255224170、2026-11-29T11:02Z）は対象SHAの祖先。`d21e9b2..c14a4e6` で`AGENTS.md`を変更したコミットは `7b8d8b6 TASK-041: 新規開発に共通規定を直接適用` のみで、`tools/test-shared2-bootstrap-smoke.ps1` は対象範囲で不変。TASK-041の記録は文書のみの手動CIを非該当（`ci: NOT_NEEDED`）としており、dispatchのみで起動する現行CIでは移行後にこの検査が走る機会がなく、本件の対象SHA dispatchで初めて顕在化した。
- ローカル再現（診断であり、CI結果の代用・補完ではない）: 対象SHAの専用worktreeで `pwsh` 7 と Windows PowerShell 5.1 の双方が同一メッセージでexit 1。内容で決定的に失敗し、実行環境固有の揺れではない。
- 性質: 製品・試験・CI定義の障害ではなく、入口文書の移行とShared2 bootstrap smoke（旧入口構成を検査する統制検査）の期待の不整合。本TASKでは直さず、事実と次の一手を記録する。対処は別TASKで、検査の期待を新入口構成に合わせるか、移行済み入口を検査から外すかを、Shared系統制の取扱い（PROJECT.mdのShared 2.x時代の文書は履歴として読む方針）と合わせて判断する。

## 記録の扱い

- 本TASKの記録完了（対象SHA・実行リンク・実結果の保存、Main統合、統合後確認）と、対象SHAのCIのPASSは別扱い。CIは**FAIL**で、合格扱いにしない。
- 記録PRは文書だけの通常PRで、これに対するCIの再dispatch・再実行はしない。
- 製品差分なしのため、本TASKでの実機起動（最新版・レビュー候補・Mainのいずれも）は**非該当**。起動により確認すべき製品変化がなく、製品の実行時挙動は対象SHAのCI内portableが担当する範囲（今回は未到達）と、TASK-042記録のWindows実機検証（参照のみ）に留まる。
