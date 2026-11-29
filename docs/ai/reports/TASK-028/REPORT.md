# TASK-028 検証・統合記録

## 選択と原因

基準Mainは `5d4997b471d36455fcbb4e622d23ab793e9df538`。ワークフローはTASK-027後も無引数でsmokeを呼んでいた。無引数は旧同期との互換入口なので、実ツリーの `4.0.0-rc.2` をリリース版制約で拒否し、次のSharedSync契約に進まなかった。

選択肢は (1) CIの2stepで現行モードを明示する、(2) 無引数や版でsmokeを自動分岐させる、(3) 固定版や旧リリース版制約を変更する、の三つ。**(1) を採用**。両stepだけに `-LocalBootstrap` を渡せば、既存の正規バリデータを通り、無引数の旧同期契約と固定lockを保てる。追加のローカル回帰検査は各stepの名前・shell・呼び出しを組で確認し、片方だけスイッチを外した二つの対照を別々に拒否する。ワークフローに新しいstepは加えていない。

## 対象SHAと判定

実装候補 `2ea0d368277ee9da0b8ce4a21d3e80ef1a9c6a03` を [実装PR #13](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/13) でMain `4b19adeaf8bbdf256e06c0d6c50589c0d9d16db0` に通常マージした。統合コミットの両親が基準と候補であること、統合ツリーが候補と一致することを確認。GitHub MainからそのSHAを取得し、専用worktreeの統合実ツリーで再試験した。TASK-027のPR #11/#12と報告は比較用で、過去の試験結果は流用していない。

| 確認 | 基準 | 実装候補 | 統合Main |
| --- | --- | --- | --- |
| CI定義のsmoke呼び出し | 両ホストでRCを拒否し次stepへ進まず | 正規バリデータを通過して次のSharedSync契約へ | 同じ |
| 明示した現行初期確認 | 対照として単独実行しPASS | CIの呼び出しでPASS | 同じ |
| 旧SharedSync隔離契約／実lockに無引数 | 59件PASS（単独実行）／意図どおりRC拒否 | 59件PASS／同じRC拒否 | 同じ |
| 統制契約／TASK形式 | 31件／62件PASS | 同じ | 同じ |
| 候補SHAガード | 空・不正・ゼロ・不一致を事前拒否、実HEADは受理 | 同じ | 同じ |
| 新回帰検査 | 未導入 | 両step明示を受理し、片方ずつの欠落を拒否 | 同じ |
| Project merge_check／root HTML | PASS／鮮度とバイト一致 | PASS／基準と同一バイト | 同じ |

Windows PowerShell 5.1.22621.6133 と PowerShell 7.7.0の実ホストで実行した。各版のworkflowから既存ガードと名前付きstepのコマンドを読み、同じ実lock、同期用envなし、同じホストごとの条件で実行した。基準で止まった箇所以降の対照は、CI列とは切り離して実行した。旧同期のリリース版で3環境変数の正確な指定・全未指定がそれぞれ成功し、部分指定・不一致・prereleaseは拒否され、各拒否で隔離fixtureのファイル一覧と内容が不変だった。

workflow全体を基準からの2つの明示引数追加と照合し、`workflow_dispatch` のみ、必須の `candidate_sha`、checkout、`contents: read`、TASK-001専用refの条件、他の検査・順序・厳しさを維持した。固定lock、正規バリデータ、旧smoke・adapter・apply、製品・root HTML・起動入口、旧TASK・旧境界検査には差分なし。

Node.js 24.19.0／npm 11.17.0で `npm ci`、各ホストで `typecheck`、`lint`、`format:check`、`test`（27ファイル・603件）、`verify:launcher`、基準からの `git diff --check` を実行。root HTMLのバイト同一性は基準・前後のSHA-256で、ビルドとの一致は `verify:launcher` で確認した。基準のCI呼び出しと実lockの旧無引数呼び出しは上記のとおり区別し、候補と統合Mainに新規FAILなし。npmの既存監査表示（14件）はパッケージ差分なし。検証補助の初回実行でPowerShell 7の空envと未指定の違いを検出し、補助側で本当に未指定にして基準・候補とも取り直した。製品や候補コードはそれに伴い変更していない。[再採取した証拠](verification.txt) を参照。

## 独立レビュー・未実施・片付け

- 進行・実装と別のローカルCodexによる読み取り専用の独立実装レビューは、候補 `2ea0d368277ee9da0b8ce4a21d3e80ef1a9c6a03` について **PASS**。差分と基準・候補の両実ホストのログ、採取手順を照合し、両step、手動トリガーとSHAガード、checkout・権限・専用ref・順序、旧契約の分離と各拒否対照を確認した。ブロッキング指摘なし。レビューは手動CI・実同期・統合後確認の判定を含まない。
- Mainには通常PRで統合。実装PRのチェック一覧とMainの保護・適用ルールを確認し、別途必須のCIやプラットフォーム上の承認はなかった。手動CIは未発火で、GitHub Actionsでの実行結果は未確認。実SharedSync、Cloud、旧TASK-001/020の境界検査の改訂は対象外。「最新版」「レビュー候補」「Main」のブラウザー試用は製品差分なしのため対象外。
- Shared claim・予約・恒久プロセスは使っていない。実行した子プロセスは試験の終了まで待機した。証拠のMain保存を確認した後、所有・実パス・未保存差分を照合して本TASK専用のworktreeと一時資源を整理する。専用枝は完了記録まで統合済みであることとrefの一致を確認できる場合だけ削除し、他TASKと元のMain worktreeは変更しない。
