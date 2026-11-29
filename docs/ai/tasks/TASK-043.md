---
schema: 1
id: TASK-043
title: TASK-042統合Mainの手動CI確認と記録
kind: chore
status: DONE
mode: direct
risk: low
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-043
touches_paths: ["docs/ai/tasks/TASK-043.md", "docs/ai/reports/TASK-043/REPORT.md"]
verification: PASS
runtime: NOT_REQUIRED
ci: FAIL
next_action: なし。CI失敗の対処・修正は本TASKに含めず、別TASKで判断する
shared:
---

## 着手条件

- GitHub Mainと取得SHAは `c14a4e6582c4153d591e09d3b99b541f6255559b` で一致（`git ls-remote origin refs/heads/main`、2026-11-29 JST）。Vite 8.2.6統合とその完了記録（[PR #33](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/33)・[PR #34](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/34)）を取り込んだ後のMainであること、Main上のTASK-042（`status: DONE`、`ci: NOT_REQUESTED`）・BACKLOG・worktree・ローカル／リモート枝・開いているPR（0件）・Governance CIの実行中・キュー（各0件）を照合し、同一後継の登録・稼働・適格な既存実行がないためTASK-043を採番した。対象SHA `c14a4e6` のワークフロー実行はAPI照会で0件。head `d21e9b2` の既存成功実行（46255224170）は対象SHAが一致しないため再利用しない。
- [ローカルCodexの新規開発](../PROJECT.md#ローカルcodexの新規開発)の単独方式。[版の確認と再開・引継ぎ](../PROJECT.md#版の確認と再開・引継ぎ)を適用。共通規定はai-dev-workflow Main `4e1a7a56ab61ace50f4f8a791ea95d5147d468f3` のAGENTS.md（blob `3f9be3841150d8bea9a50468e8deabee17867a16`）とRULES.md（blob `3c6da7d8ceb0dd6ef93f608a82b5ae1722b263a5`）を参照のみ。PROJECT.mdの参照版条項により共通規定の直接適用・DEV-06の予約・Shared claim・Cloudは使用しない。Projectの固定参照 `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` を差し替えない。
- 対象はTASK-042の[Vite 8.2.6統合・記録反映後のMain](https://github.com/Osato-Gasu/Personal-Finance-Planner/commit/c14a4e6582c4153d591e09d3b99b541f6255559b)。TASK-042は`status: DONE`のまま変更せず、同TASKの製品候補レビューとローカル合格（[REPORT](../reports/TASK-042/REPORT.md)）は参照のみ。TASK-042の完了記録に「dispatchは別許可が必要で未実施、同一SHAのGovernance CI実行は双方0件でPASS扱いにしていない」とある残確認を、本TASKが別TASKとして実施する。
- **単独実装。独立実装レビュー不要。** 既存CIを変更せず1回実行し、その結果を記録するだけで、製品・試験・CI定義・依存は一切変更しないため。修正が必要になった場合も本TASKに含めず、別TASKとしてレビュー要否を判断する。
- ユーザー許可（渡し文の時点で有効）: 読み取り照合、対象SHAへの手動CI最大1回、記録の作成・検査、専用記録枝へのpush、記録PRの作成・Main統合、統合後の記録確認、所有資源の片付け。製品実装、依存更新、CI定義の変更、公開、実データや通常プロファイル操作、OS設定変更、既存枝の削除は対象外。ローカルmain（後退した`1c6ade2`）と元のMain checkoutは動かさず、専用worktree（基準SHAにdetachedで作成後`local/TASK-043`へ切替）だけを使う。

## Requirements

- 適格な既存実行がなければ、対象SHAと一致しているMainに既存のGovernance CIを1回だけ手動起動する（event `workflow_dispatch`、`candidate_sha` = 対象の完全SHA）。同一SHA・同一ワークフローの適格な既存実行があれば再利用し、実行中があるなら二重起動しない。Mainが進んで対象SHAへの正規dispatchが保証できなければ止める。古いSHAの強制選択、別SHAでの代用、無断の再実行はしない。
- `candidate_sha`・実行head・checkoutの完全SHA一致を、`Exact candidate SHA guard` stepの結果とAPIの`headSha`で確認する。一致しないものは合格に数えない。
- 実行結果として、両PowerShellの統制検査、Node検査（setup-nodeの`.nvmrc`解決）、root HTMLの鮮度（`Verify committed root launcher freshness`）、最終step `Test standalone file build` の到達と結果を記録する。portableのログから合成JSONの保存・復元、実行時ネットワーク要求とコンソール・ページエラーの結果を確認する。最初の失敗・未到達・非該当を区別して記録し、FAILでも製品やCIを直さない。
- 実行・ジョブのリンク、対象SHA、実結果を本TASK記録に保存し、文書だけの通常PRでMainに統合する。記録の完了とCIのPASSは別に扱い、記録PRへの再dispatchはしない。統合後、Mainから記録が辿れることを確認し、本件専用のworktree・枝だけを片付ける。

## Acceptance

- 対象SHAの手動CI実行1回のリンク・SHA一致・結果が本TASK記録に保存されていること。
- 記録は文書だけの通常PRでMainに統合され、Mainから辿れること。

## 証拠

[対象SHA手動CI確認の証拠](../reports/TASK-043/REPORT.md)を参照。

## 完了

- 対象Main `c14a4e6582c4153d591e09d3b99b541f6255559b` に適格な既存実行がないこと（API照会0件、head `d21e9b2` の成功実行は対象SHA不一致で再利用せず）、実行中・キュー0件を確認し、Governance CIを1回だけ手動起動した（event `workflow_dispatch`、`candidate_sha` = 対象の完全SHA）。
- [実行 46265301161](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46265301161)・[ジョブ governance（141353828027）](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46265301161/job/141353828027) は **failure**（2026-11-29T13:01:53Z開始、13:03:00Z終了）。`Exact candidate SHA guard`（step 3）の成功とAPI `headSha`、stepログの`CANDIDATE_SHA`で、入力・実行head・checkoutの完全SHA一致を確認した。一致しないものは合格に数えていない。
- 区別の記録: **最初の失敗**はstep 7 `Test Shared2 bootstrap smoke (PowerShell 7)` の `current entry has an invalid section for new local route`。step 8以降（PS5.1系の統制検査、Node検査、npm ci、typecheck、lint、format:check、test系、Build、root HTML鮮度、Test standalone file build、portable）は**未到達**で、portableの合成JSON保存・復元やネットワーク要求・エラーのCIログは存在しない。step 4のTASK-001境界検査は**非該当**（refがmainでskip）。両PowerShellのうちCI上ではPS7系のみ到達。失敗内容は専用worktreeの両PowerShell（7・5.1）で同一に再現し、内容で決定的（環境由来ではない）。
- 原因の切り分け: 対象SHAの`AGENTS.md`はTASK-041（`7b8d8b6`、共通規定直接適用）で入口経路を書き換えた一方、`tools/test-shared2-bootstrap-smoke.ps1` は旧入口構成（step 2が「ローカルCodexの新規開発」アンカー）を期待したまま不変で、両者の不整合が失敗の直接因。最後の緑実行 `d21e9b2` は移行前で、CIがdispatch専用のため移行後にこの検査が走る機会がなく本件で初めて顕在化した。製品・試験・CI定義の障害ではなく、**製品もCI定義も直さない**。対処は別TASKで判断する。
- 本TASKの記録完了と対象SHAのCIのPASSは別扱い。CIは **FAIL** で合格扱いにせず、TASK-042の`ci: NOT_REQUESTED`は変更しない。本TASKは製品差分ゼロの記録のみのため、実機起動（最新版・レビュー候補・Mainのいずれも）は非該当。別ブラウザーのローカル結果でCIのportable未到達を補わない。
- 本TASK記録（TASKファイルと証拠REPORTのみ）を文書だけの通常PRでMainに統合し、記録PRへの再dispatchはしない。統合後、Mainから記録が辿れることを確認し、本件専用のworktree・枝（ローカル/リモートの`local/TASK-043`）だけを片付ける。既存枝・元のMain checkout・ローカルmain（`1c6ade2`）は変更しない。


## 対象外

- 製品実装、依存更新、試験・CI定義の変更、公開・配布、実データ・通常プロファイルでの起動操作、OS設定変更、既存枝の削除。
- 本TASKは製品差分ゼロの記録のみのため、製品の実機起動（最新版・レビュー候補・Mainのいずれも）は非該当。起動して確認すべき製品変化がなく、製品の実行時挙動は対象SHAのCI内portableとTASK-042の記録（参照）で確認される。別ブラウザーのローカル結果でCIの結果を補わない。
