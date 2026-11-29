# TASK-026 検証・統合記録

## 対象と選択

- 基準 Main `8111a8818bd9652c285dddd273d770705bb73695`、試験済み候補 `90a5e987e1da978e52fa3a64c857f1dd5ffa7c07`。
- 選択肢は事前チェックの正規表現だけを広げる案と、正規バリデータを呼ぶ案。後者を採用した。schema・リポジトリ・版・SHAの判定を一箇所に保ち、事前チェックは正規バリデータのプロセス終了コードが 0 であることを引き続きアサートする。後続のアサーションと負例はそのまま。
- 共通ルールは最新 Main と Project の固定参照を読み比べ、ローカルCodexには Project の新規経路のみを適用。TASK-021 の再開・旧claim・別TASK資源の利用は行っていない。

## ローカル試験

Windows PowerShell 5.1.22621.6133 と PowerShell 7.7.0 で同じ結果。専用試験は基準・候補それぞれの隔離Git worktreeで、実際の `test-governance-contract.ps1` を実行した。対照には履歴 `2853db2` の schema 2・Shared `2.0.8` lock（`a306ba59f33b156c1e801618bdfa892c411ce7d0`）を使用し、拒否例では対照から各項目を一つだけ変えた。隔離コピー以外のlockは変更していない。実行結果は [検証ログ](verification.txt) に抜粋した。

| ケース | 基準 | 候補 |
| --- | --- | --- |
| 正規バリデータ、固定 `4.0.0-rc.2` | PASS | PASS |
| 統制契約、固定 `4.0.0-rc.2` | 対象アサーションで誤拒否 | PASS、31件 |
| 統制契約、履歴 `2.0.8`（後続の対照） | PASS、31件 | PASS、31件 |
| 誤リポジトリ、schema 1、不正な版 `4.0-rc.2`、ゼロSHA、40桁の非16進SHA | — | 指定の診断で各 exit 1（期待どおり） |
| `test-task-formats.ps1` | PASS、62件 | PASS、62件 |
| `test-shared2-bootstrap-smoke.ps1` | 既存FAIL（released numeric semver） | 同じ |
| `test-shared-sync-contract.ps1` | 既存FAIL（smoke accepts exact env target） | 同じ |

基準の実lockでは対象事前チェックで止まった。履歴lockの対照では基準でも後続31件まで通過し、候補の実lockでも31件通過した。隣接する別スクリプトの2件は、実lockで基準と候補の同じ診断を確認したため既存FAILとして分離した。

Node.js 24.19.0／npm 11.17.0 で `npm ci` 後、Project の `typecheck`、`lint`、`format:check`、`npm test`（27ファイル・603件）、`verify:launcher` と `git diff --check <基準> <候補>` がすべて exit 0。候補の実装差分は対象スクリプトのみ。既存のTASK・旧保持、Shared固定版と正規バリデータ、CI設定・保護、製品、root HTMLに変更なし。

## レビューと Main

- 独立実装レビュー **PASS**。進行・実装に関与しない別のローカルCodex実行が、候補 `90a5e987e1da978e52fa3a64c857f1dd5ffa7c07` の差分、両PowerShellの正常例・拒否例、既存FAILの比較、固定版・正規バリデータ・保護対象の不変と merge_check の証拠を読み取り専用で照合した。指摘なし。レビューによる試験の再実行は行っていない。
- [実装PR #9](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/9) で Main `331fdfdb3d74c5c338dab8dec2c950beedec7a70` に通常マージ。両親が基準と試験済み候補であり、候補と統合ツリーに差分がないことを確認した。
- GitHub Mainから取得した上記統合SHAで、正規バリデータと統制契約31件が両PowerShellでPASS。 `npm run verify:launcher` もPASS。固定lockと正規バリデータ、およびroot HTMLのSHA-256は基準・候補・統合Mainで一致した。

| ファイル | SHA-256 |
| --- | --- |
| `docs/ai/SHARED_RULES.lock.yml` | `7b2ef8591cb74688ca2a8a0c44b480d4edae8e35937619787ef1611a27ba9198` |
| `tools/validate-ai-governance.ps1` | `61338561996a396ab0b92d73a67369b1a152c2f4d945f16481860b10c4b3ba35` |
| `Personal-Finance-Planner.html` | `ff3d3e43b2595d335bf79e5aed476cd2f519fcf46d9b0d83a0482c293b3c6b56` |
| `index.html` | `71e2f37d109acafd34056b4d1ea841be6a67b4b7c0f2ba9a1495816037a44cc0` |

手動CIは未実行。workflowは `workflow_dispatch` のみで、実装PRのチェック一覧は空。CI PASSとは記録しない。Cloud実測は対象外。「最新版」「レビュー候補」「Main」の製品実機試用はすべて対象外。製品コード、配布物、動作に変更がなく、変更対象が統制試験のみのため。証拠の保存後に、本TASK専有の作業枝・worktree・一時ファイルだけを片付ける。
