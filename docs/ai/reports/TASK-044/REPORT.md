# TASK-044 検証・統合記録

[タスク](../../tasks/TASK-044.md) · [実装PR #36](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/36)

## 選択肢と判断

- 現行の明示モードをTASK-041の承認済み入口に合わせ、旧無引数モードを変えない案を採用した。入口の規定・権限は変更せず、正規バリデータの実行と拒否を維持できるため。
- 明示モードで旧・新の両見出しを許す案と、検査自体を外す案は不採用。経路間の混同または拒否条件の後退を見逃すため。
- SharedSync隔離試験が現行入口を流用する問題は、旧本体側を現行入口に合わせず、移行前の正しい旧形式を隔離入力として固定した。出典は `d21e9b26582722ec800cbac0e9fa5e74e1ef9d75`。既存の歴史的Shared fixture、59件のアサーション、親stepシミュレーションの成立条件は維持した。

## ローカル検証・独立レビュー

- 基準 `57cd117e2ddffb257223400f8fb6e02271d3b23b` の明示 `-LocalBootstrap` は実ホスト PowerShell 7.7.0 / Windows PowerShell 5.1.22621.6133 とも **exit 1**、`current entry has an invalid section for new local route`。TASK-043の最初の失敗と一致。後続のSharedSync隔離契約も同じ基準で、最初の正規env targetの旧入口判定に失敗して親step **exit 1**（両ホスト）。ルートの現行RC lockは基準・候補とも無引数で **exit 1**（released numeric semver拒否）。
- 最終候補 `b460f564d6879744bd385364d7a6d0913a81fa65`、tree `f5c58a8e73b48ce812922c8835801ba1b4cb5d32`。最終候補で両ホストの明示 `-LocalBootstrap` と正規バリデータは **PASS**。隔離した文書改変13件（共通リポジトリ欠落・誤参照、同一コミットRULES欠落、旧／現行節の混同、旧入口の追加、停止条件の反転、固定条件、Project/product正本、製品不変条件等）と、正規バリデータの失敗伝播を所定の診断・exit 1で確認。
- 両ホストでCIの明示スイッチ契約は **PASS**。旧無引数SharedSyncの隔離契約はそれぞれ **59件 PASS**（正規env有無、lock/環境/RC/adapterの拒否、既存Shared fixtureを含む）。親stepは正常 **exit 0**、意図的なlock外書込みを拒否して **exit 1**。元の作業領域、無関係なtempファイルは不変、fixtureの残置なし。
- Project `merge_check` は型・lint・整形・テスト610件・launcher鮮度・差分確認すべて **PASS**（Node 24.19.0、npm 11.17.0、依存導入は `npm ci`）。root HTMLは **322281バイト**、基準と候補のGit blobは `5f48d263c1f9a155ce12fb7bf6b9c50d49875b02` で同一。SHA-256 `f15628e98439d4e591421a73d6b5c64d720064213684db3651b82582779e0182`。初回候補での両ホストのgovernance contract（31件）と、レビュー前候補でのcompletion simulation（37件）の対象は最終候補で不変。
- 独立実装レビュー初回（GPT-6.2 Astra／Medium）は `a9f4322866c8365062550618169ec4200651985f` に要修正2件（旧経路を追加した手順5、読取限定の反転）。同じ実装担当が自力修正1回で両拒否を追加。独立再レビュー（GPT-6.2 Astra／Medium）で最終候補 **PASS**。レビュー担当は両PowerShellで正常と指摘の異常2件を読み取り専用で独立照合。設計レビューおよび修正支援は不使用。
- 製品ソース、依存、生成HTML、CI定義、SHAガード、lock、adapter、apply、AGENTS/PROJECT、TASK-041〜043の経路・判定・証拠は変更なし。製品の手動バッジ起動・本人試用は **非該当**。差分が統制試験と記録のみで、手動起動で確認すべき製品変更がないため。CIのEdge検査とは別判定。

## 通常PRでの統合

- 試験・レビュー済みの同一SHAを専用枝にpush。[PR #36](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/36) は通常PR、差分7ファイル、mergeable、基準との差は後退なし。GitHubの必須status check／PR review設定なし（branch rules空、branch protectionなし）、Projectのmerge_checkと独立レビューを別途充足。最新共通規定の同一SHA両ファイルとMainを試験・レビュー・統合前に再照合。
- 実装統合コミット `9bea892dd0b028b940dc9b8234dab00b13316300` = 実行直前のリモートMain = fetchしたMain。第1親は基準、第2親は試験・レビュー済み候補。統合tree `f5c58a8e73b48ce812922c8835801ba1b4cb5d32` は試験済み候補と同一（差分ゼロ）。

## 統合後の既存手動CI

- [Governance CI 46267338150](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46267338150) · [job governance 141360160725](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46267338150/job/141360160725)。起動前に対象SHAの適格な既存実行0件、キュー・実行中等0件。既存 `.github/workflows/ci.yml` を `workflow_dispatch`・ref `main`・`candidate_sha=9bea892dd0b028b940dc9b8234dab00b13316300` で1回だけ起動。事後クエリも対象1件、`run_attempt=1`、最終 **success**（2026-11-29 13:25:00〜13:33:43 UTC）。
- `candidate_sha`、Actions APIの完全 `head_sha`、checkoutログの完全SHAはすべて `9bea892dd0b028b940dc9b8234dab00b13316300`。step 3 `Exact candidate SHA guard` は実際の `git rev-parse HEAD` との比較で **success**。

| Step | 結果 |
| --- | --- |
| 1–3 セットアップ・checkout・SHAガード | PASS |
| 4 TASK-001候補境界 | 非該当。Mainのため設計どおり skipped |
| 5–8 PowerShell 7 統制・契約・明示smoke・SharedSync | PASS。SharedSync 59件、正常step exit 0／意図した拒否step exit 1 |
| 9–12 Windows PowerShell 5.1 同検査 | PASS。同じ59件、親step exit 0／1 |
| 13–23 Node・導入・型・lint・整形・全体／個別テスト・build | PASS。setup-nodeは `.nvmrc` = 24 を Node v24.22.3 に解決 |
| 24 root launcher鮮度 | PASS。322281バイト |
| 25–26 両PowerShellの完了自動化検査 | PASS |
| 27 Test standalone file build | PASS。Edge `msedge` 158.0.4370.33、`file://` |
| 後処理 | PASS |

- Edgeログで合成JSONの保存・実ダウンロードからの復元、handoffと自動バックアップ、保存状態の保全、`runtimeRequests=0`、`consoleErrors=0`、`pageErrors=0` を確認した。失敗・未到達はなし。条件分岐のstep 4のみ非該当。
- 記録差分は本書とTASKファイルのみ。記録PRに対する再dispatch・再実行は行わない。
