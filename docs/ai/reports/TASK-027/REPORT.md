# TASK-027 検証・統合記録

## 選択と原因

基準Mainは `c8566acf2064417d4c5f51cea1b4e0f36cf2c213`。既存の無引数smokeは、実ツリーでは正規の `4.0.0-rc.2` を旧リリース版制約で拒否した。一方、旧契約試験の `smoke accepts exact env target` の子は、リリース版 `2.0.7` がlockと一致した後に `Project bootstrap is not the Shared 2 bootstrap` で停止。隔離コピーでAGENTSだけを履歴版にすると `financial safety owner is incomplete` に進み、PROJECTも履歴版にすると同じenvでも無envでも通った。見出しと製品不変条件は別々の障害だった。

選択肢は (1) 版の正規表現だけを広げる、(2) 環境の有無やドキュメントの見た目で現行検査に自動分岐する、(3) 現行検査を明示して、無引数を旧契約に保つ、の三つ。**(3) を採用**。無環境の旧smokeもリリース版を検査するため、envなしを現行への切り替え条件にできない。文書の書式や版の値を使った暗黙分岐も、同期のリリース版境界と開発入口を再び結び付ける。現行検査ではTASK-026と同じ正規バリデータを別プロセスで呼び、現行入口の参照先・節と、製品不変条件の各項目を確認する。旧smokeでは固定版の判定を流用せず、リリース版・完全なidentity・実lockとの一致とadapterの境界を維持する。旧文書の完全な組と、現行文書の組のどちらでも旧smokeを実行できる。

現行のローカル確認は `pwsh -NoProfile -File tools/test-shared2-bootstrap-smoke.ps1 -LocalBootstrap`。Windows PowerShell 5.1の場合は `powershell.exe` で同じ引数を使う。旧Shared 2.0.8の `a306ba59f33b156c1e801618bdfa892c411ce7d0` の `tools/sync-shared-downstreams.ps1` を読取確認し、adapterのapply／smoke呼出しに3つの `SHARED_SYNC_SOURCE_*` を渡し、smoke後に `AllowedPaths` 外の変更を拒否することを確認した。実同期は起動していない。

## 比較結果

Windows PowerShell 5.1.22621.6133 と PowerShell 7.7.0 の実際の子プロセスで確認した。候補は `b64ac51a49fb50afea14383d7dcdcf4b1b40c0f8`、実装PRの統合Mainは `008c3eeee4ce21e040e3ac78fd455225ceabce01`。下表は両ホストで同じ結果。[検証ログ](verification.txt) に各SHA、子の診断、拒否と無変更の対照を記載した。TASK-026の報告は比較参照のみで、下表の統制契約は全段階で実測した。

| 確認 | 基準Main | 試験済み候補 | 統合Main |
| --- | --- | --- | --- |
| 現行 lock の正規バリデータ | PASS | PASS | PASS |
| 現行入口の明示ローカル初期確認 | 未導入 | PASS | PASS |
| 旧共有契約の正規 env と隔離fixture | 旧見出しで FAIL | PASS（59件） | PASS（59件） |
| 履歴の旧文書＋リリース版 lock、無env | PASS | PASS | PASS |
| 履歴の旧文書＋prerelease lock、無env | 拒否 | 拒否 | 拒否 |
| 実ツリーの RC lock、無引数の旧smoke | 既存 FAIL | 同じ FAIL | 同じ FAIL |
| TASK-026 統制契約／TASK形式 | 31件／62件 PASS | 同じ | 同じ |
| Project merge_check／root launcher鮮度 | PASS | PASS | PASS |

旧契約では誤repository、schema 1、非正規版、不正／ゼロSHA、部分env、version／commitの個別不一致、prerelease（env側・lock側）、lock外の許可宣言を拒否。正常applyでlockだけが変わり、拒否ではfixture全ファイルの一覧とSHA-256が一致した。現行確認は入口のリンク・参照節・TASK正本の欠落、各製品不変条件の欠落、ローカルモードと同期envの併用、誤repository／schema／version／SHAを拒否した。正規バリデータに到達した異常lockは、その固有診断とexit 1で照合した。

Node.js 24.19.0／npm 11.17.0で `npm ci`。Projectの `typecheck`、`lint`、`format:check`、`npm test`（27ファイル・603件）、`verify:launcher`、基準からの `git diff --check` がすべてexit 0。基準・候補・統合Mainでroot HTML、固定lock、正規バリデータ、apply、adapter、CI定義のバイト内容が一致した。今回の比較範囲では新規FAILなし。npm ciの既存の監査表示（14件）は三段階で同じだった。初回ローカル候補では5.1の子ホスト表示だけが引数の引用解釈で失敗し、診断プローブを修正してから試験し直した。

## レビュー・統合・残件

- 独立実装レビュー **PASS**。同じ候補SHAの差分、正常・拒否・無変更の証拠、無引数のadapter契約と現行検査の分離、保護対象の不変、merge_checkを読み取り専用の別担当が照合した。最初のレビューは候補 `70da1c6444693dc43f8c039eb0c160a7b3e149e2` に対し2件の要修正。実在するCodex Cloud節への誤リンクと、データ保全からのインポート／エクスポート・取消条件の欠落を拒否するよう修正し、両ホストで再試験後、最終候補の再レビューで解消を確認した。
- [実装PR #11](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/11) を通常マージ。統合コミットの両親は基準とレビュー済み候補で、統合ツリーは候補と一致。GitHubのMainから取得したそのSHAの実ツリーで、両PowerShellとmerge_checkを再実行した。
- CI定義とadapterの既存コマンドは移行しない。手動CIも起動しておらずCI PASSではない。無引数のCI smokeが実ツリーのRC lockで失敗することは既存のまま。旧TASK-001/020の境界検査・実同期・Cloudは対象外で未実施。「最新版」「レビュー候補」「Main」の製品ブラウザー試用も製品差分がないため対象外。
- Shared claim、予約、他のセッションの保有資源は使用していない。本TASKの証拠保存後に専有枝・worktree・一時資源だけを整理する。
