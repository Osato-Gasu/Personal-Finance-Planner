# TASK-046 検証記録

## 選択肢／採った案／理由

現行範囲内の lockfile 限定更新、依存宣言で固定、一括更新、見送りを比較。lockfile 限定更新を採った。既存の `^4.1.10` は4.1.12を許容し、この版で両対象を解消できる。宣言変更・overrides・一括更新・攻撃再現・試験緩和は行わない。[GHSA-82fw-gwwq-j7x9](https://github.com/advisories/GHSA-82fw-gwwq-j7x9)／[GHSA-qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8)。

npm 11.17.0の `npm update vitest --package-lock-only --ignore-scripts --no-audit` が4.1.12を解決。試験候補を固定する前に、付随更新された `@jridgewell/sourcemap-codec`、`chai`、`tinyrainbow` のエントリを基準に戻した。いずれも上流の依存範囲を満たす。Vitestおよび同版指定の expect、mocker、pretty-format、runner、snapshot、spy、utils だけが4.1.10→4.1.12。任意peerのbrowser-webdriverioは上流manifestの `^4.1.11` だが、実依存には存在しない。Vite 8.2.6、source-map-js 1.2.2、ESLint系を含む他の依存は不変。[8パッケージの取得先・integrity照合](registry-metadata.txt)。

## 基準・候補の検証

- 基準 `4a0f455d7b16df2ae8f074cfccc9e42d59b802d6`、試験候補 `60359323442c10d4e35e7bb712570e1fa432f4c8`、tree `6623c41121de73410bbc463267c735ff205e1de9`。Windows Node 24.19.0／npm 11.17.0。同じ環境で `npm ci --no-audit` は両方合格（137パッケージ）。[依存木・監査・試験の比較](comparison.txt)。
- [基準の実依存木](tree-baseline.json) と [候補の実依存木](tree-candidate.json) を比較。Vitest／mocker はどちらも基準の4.1.10から候補の4.1.12へ。GHSA-82fw-gwwq-j7x9 は Vitest とmockerの直接告知から消失、GHSA-qxg6-89mg-rqv8 はmockerの直接告知から消失。[基準監査](audit-baseline.json)／[候補監査](audit-candidate.json)。新規告知ゼロ。既存の対象外10監査行（高1・中9）が残り `npm audit` は exit 1。Vitest関連行以外は不変。
- [merge_check 全件と個別suite](local-verification.txt) は合格。通常の `npm test` は両方28ファイル・610件全件合格。別途JSONレポートのファイル名・各試験の完全名・合否がすべて一致し、既存mock利用7ファイルも全件合格。[基準JSON](test-baseline.json)／[候補JSON](test-candidate.json)（端末パス除去）、[比較用一覧](test-normalized.json)。固定試験・設定・製品ソース・CI定義は不変。
- root HTMLの基準・候補と再生成 `dist/index.html` 4点は同一バイト。322281バイト、SHA-256 `f15628e98439d4e591421a73d6b5c64d720064213684db3651b82582779e0182`。[ハッシュ](html-hashes.txt)。開発依存の配布HTML混入なし。
- 別担当（GPT-6.1 Terra／Medium）の[隔離Edge](portable-msedge.txt)／[隔離Chrome](portable-chrome.txt)ともに合格。候補で Windows の一時プロファイルとコンテキストを使う既存ランナーを `file://` で実行。6経路と合成JSON実ダウンロード・復元、実行時通信・コンソール・ページエラー各0を確認。ゼロ件はアプリの実行時監視であり、ブラウザー背景通信の監査ではない。
- 通常バッジ「最新版」「レビュー候補」「Main」の手動確認および本人試用は非該当。配布HTMLが基準と同一バイトで隔離試験も合格し、起動・保存・その他挙動への変更なし。公開、実データ、実プロファイル、本番確認は範囲外。

## 独立実装レビューと統合

- 第1回の独立レビュー（読み取り専用GPT-6.2 Astra／Medium）は上記候補SHA／treeに **APPROVED**。差分、registry、実依存・監査、テスト原票、merge_check、HTML、隔離ブラウザー証拠を独立照合。比較用スクリプトは書込みを省いて再実行し、重い試験の再実行なし。必須指摘・緩和なし。自力修正・支援枠未消化。
- 区切りごとに最新Project入口・PROJECTおよび共通mainを照合。共通規定は `c5699c5d3696a6362ab7516bbfa1fbb3be5b45b6` のAGENTS.md（blob `1773bdc511ca8c2dcd676657545847ff8692e103`）、RULES.md（blob `897b1690b76c3e433521c4f4e69dd0b85912d036`）。
- [実装PR #40](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/40) は通常PR。承認済み候補headで通常マージ。実装統合 `b7ce7efcac6da0263f13b538acf142e89b511c2c` はリモートMainと取得SHAで一致。第1親は基準、第2親は候補、treeは候補と同一。候補→統合差分0。[統合時の照合](integration.txt)。

## 実装統合SHAに対する手動CI

- [手動CI 46271719740](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46271719740)／[governance job 141373900345](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46271719740/job/141373900345) は合格。起動前の適格既存実行0件、実装統合SHAで1回だけdispatch、事後も1件かつ run_attempt=1。他SHAの結果は流用しない。
- 入力 `candidate_sha`、実行APIの `head_sha`、実checkoutがすべて `b7ce7efcac6da0263f13b538acf142e89b511c2c`。SHAガードも合格。両PowerShell検証、Node v24.22.3、全610件、HTML鮮度、完了自動化、最後のportableは合格。Edge 158.0.4370.33の合成JSON実保存／復元と、実行時通信・コンソール・画面エラー各0をログで確認。
- FAIL・未到達・未確認なし。TASK-001候補境界のstepだけ条件どおり非該当。[実行ID・工程一覧・照合ログ](ci-verification.txt)。この記録だけの統合はdispatchしない。
