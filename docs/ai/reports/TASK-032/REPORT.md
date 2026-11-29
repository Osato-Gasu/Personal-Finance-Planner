# TASK-032 手動CIのActionをNode.js 24対応版に更新

[タスク](../../tasks/TASK-032.md) · [試験証跡](verification.txt)

## 選択肢／採った案／理由

- **採用は両Actionの `v5`。** 既存のメジャータグ指定を維持し、Node.js 24を宣言する最初の安定メジャーへ進めた。実際の参照は checkout [v5.1.0](https://github.com/actions/checkout/releases/tag/v5.1.0)（`fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09`）と setup-node [v5.0.0](https://github.com/actions/setup-node/releases/tag/v5.0.0)（`a0853c24544627f65ddf259abe73b1d18a591444`）。メジャータグは可動のため、統合前の解決SHAと実行中のダウンロードSHAを照合した。
- **v4の継続・警告抑制・環境変数による強制切替は不採用。** v4のAction宣言はNode.js 20のままになる。**v6以降への更新も不採用。** checkoutの認証保存先の変更など、今回必要のない上位メジャーの挙動変更を持ち込まずに目的を満たせる。
- **統制契約の2か所のみ更新。** 先行候補 `6cb3dd42653efb8492782fe4853ed1d6ea0aab4b` では、両PowerShellで `FAIL: CI contains actions/setup-node@v4`（exit 1）を再現。追加のユーザー許可により、存在とSHAガード順序の比較対象を同じ `v5` に揃えた。契約の緩和・迂回やSharedSyncハーネスの変更はない。

## 公式資料との照合

- **checkout。** [最初のv5リリース](https://github.com/actions/checkout/releases/tag/v5.0.0) と [action.yml](https://github.com/actions/checkout/blob/fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09/action.yml) で `node24`、最小runner `2.327.1`、main/post `dist/index.js` を確認。Windows x64/arm64向け配布は [runner v2.327.1](https://github.com/actions/runner/releases/tag/v2.327.1) に存在。既定repository、event ref/SHA、`fetch-depth: 0` の全履歴、既定GitHub tokenとローカルGit設定への保持・postでの解除を維持。v5.1のfork checkout制限は今回の `workflow_dispatch` では非該当。v6形式の古い認証設定を探す追加cleanupは今回の認証保存方式を変えない。権限は `contents: read` のまま。
- **setup-node。** [v5リリース](https://github.com/actions/setup-node/releases/tag/v5.0.0) と [action.yml](https://github.com/actions/setup-node/blob/a0853c24544627f65ddf259abe73b1d18a591444/action.yml) で `node24`、最小runner `2.327.1`、`dist/setup/index.js` と成功時の `dist/cache-save/index.js` を確認。`.nvmrc` は `24` のまま。新規 `package-manager-cache` は既定trueだが、明示した `cache: npm` が優先され、`package.json` に `packageManager` はない。root lockfileでnpmキャッシュを扱う条件、既定token、registry認証設定の未指定は不変。キャッシュが完全一致で復元される場合はpostで再保存しない。

## 同一候補の試験と独立レビュー

基準Main `cf01d4755cbfe3faa649a49677924b58c777ca7d`。共通規定の参照版 `ed43e24f4381e0fa345ef65d799c033481c9fb2d` は別で、直接適用・DEV-06予約・Shared claimなし。ローカル単独候補 `0bc0e9630ea63d56da5568cc8527b31927012e79`（tree `24704b72d0cf62ac4adb5a425cbbb52721f09a2c`）。

- Node.js 24.19.0、npm 11.17.0。 `npm ci`、Project merge_check（typecheck、lint、format:check、27ファイル603テスト、verify:launcher、基準と候補のdiff check）、Windows Edgeの `file://` portableがPASS。固定ルール69、NISA 68、iDeCo 86、概要28テストもPASS。
- PowerShell 7.7.0とWindows PowerShell 5.1.22621.6133で統制バリデータ、統制契約31件、現行bootstrap smoke、SharedSync正常59件と既存負例をそれぞれ確認。SharedSync harnessはexit 0、内側の意図的違反はexit 1。隔離領域外の不変とfixtureの掃除を確認。
- ワークフローは参照2行のみ、統制契約は追加許可済みの参照2行のみ。手動起動、ガード、TASK-001専用ref、検査順、依存・製品・ハーネス・旧TASKは不変。root HTMLのblob `d393ba12064b8d72f7849ee27ac1969d36254537`、SHA-256 `ff3d3e43b2595d335bf79e5aed476cd2f519fcf46d9b0d83a0482c293b3c6b56`、316608 bytesと鮮度を確認。
- **独立実装レビュー第1回 APPROVED、必須指摘なし。** 進行・実装と別の読み取り専用のローカル担当が上記候補SHA/treeと試験証跡、差分境界、公式安定版・ランナー要件、checkout・認証・キャッシュ・後処理、イベントと検査順序の維持を照合。編集・試験再実行・GitHub書き込みは行っていない。

## 統合と手動CI

[実装PR #20](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/20) を通常マージ。GitHub上の追加必須チェック・レビュー要件なし。実装統合Mainは `d053192553b0304f7d817d37cf6c543a01620201`、第1親は基準、第2親はレビュー済み候補で、treeは同候補と一致。

旧 [実装統合 `785c0dab`](https://github.com/Osato-Gasu/Personal-Finance-Planner/commit/785c0dab6d56253eb0e23e76364969c15f00d81c) の [実行 46241531299](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46241531299) は比較のみ。対象2 Actionを挙げたNode.js 20非推奨警告があった。旧PASSは新候補へ流用していない。

実装統合SHAの適格な既存実行は0件。2026-11-29 08:56:17 UTCに `ref=main`、`candidate_sha=d053192553b0304f7d817d37cf6c543a01620201` で一度だけ送信。API応答で [実行 46244948873](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46244948873) を受領。

[governance job 141289875689](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46244948873/job/141289875689) は **PASS**（attempt 1、08:56:21–09:01:17 UTC）。実行head・checkoutログ・ガード入力はすべて実装統合SHA。runner 2.338.2、`windows-2025-vs2026`。ダウンロードされたAction SHAは事前に照合した2つと一致。対象SHAの実行は完了時点でも1件。

| 範囲 | 判定 |
| --- | --- |
| セットアップ、全履歴checkout、SHAガード | PASS |
| TASK-001専用ref | 非該当。Main実行のためskip |
| PowerShell 7／5.1の統制・smoke・SharedSync | PASS。各統制契約31件、SharedSync正常59件、既存の負例exit 1、fixture掃除 |
| Nodeセットアップ・依存・全検査・ビルド・root HTML鮮度 | PASS。Node 24.22.3、npmキャッシュ復元、全体試験27ファイル、root 316608 bytes |
| 両PowerShellの完了自動化、最後のEdge `file://` portable | PASS。完了自動化は各37件 |
| setup-node／checkoutのpostとComplete job | PASS。npmキャッシュは完全一致で再保存せず、checkoutはローカルGit認証ヘッダを解除 |

対象2 Actionの **Node.js 20非推奨警告は0件**。その他はsetup-nodeの `DEP0040`（`punycode`、実行とpost）と `DEP0169`（`url.parse()`、実行）、`npm ci` の依存監査14件（moderate 11／high 3。比較実行でも同数、依存は不変）。失敗・未到達なし。キャッシュミス時の新規保存は今回のcache hitでは非該当（成功時postの条件と実装は静的照合済み）。必須確認に未確認なし。記録だけのMainには追加起動しない。

## 非該当と整理

製品差分がないため「最新版」「レビュー候補」「Main」の手動ブラウザー試用はすべて非該当。既存の自動portableで確認した。Shared実同期、Cloud、公開、実データ、OS・GitHub設定の変更なし。

証跡の統合後、本TASKで作成した専用枝とworktreeだけを、作成時の所有・解決済み実パス・HEAD・未保存差分・Mainからの到達性を照合して整理する。関連しない作業領域と枝は保持する。記録統合後の最終Main SHAと整理結果は最終報告に残す。
