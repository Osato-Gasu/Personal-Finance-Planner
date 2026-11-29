# TASK-042 Vite 8.2系 保守更新の証拠

[タスク](../../tasks/TASK-042.md) · [基準監査](audit-baseline.json) · [候補監査](audit-candidate.json) · [基準依存経路](tree-baseline.txt) · [候補依存経路](tree-candidate.txt) · [Windows検査](verification.txt) · [最終候補・統合後検査](integration-verification.txt)

## 選定

2026-11-29 JST、Windows・Node.js 24.19.0・npm 11.17.0、npm公開レジストリ。同じ専用worktreeで基準 `f6c72c66a229f84db7afb399c7fb593f438581c8` と候補をそれぞれ `npm ci --no-audit` でインストールし、別コマンドの `npm audit --json` と対象パッケージの `npm ls --all` を採取した。両監査の終了値は、既知項目が残るため1。GitHub一次資料とnpm監査は別の根拠として扱った。

| 一次資料 | Vite 8.2系の判定 |
| --- | --- |
| Launch Editorの [GHSA-587h-7wmj-h5pm](https://github.com/vitejs/launch-editor/security/advisories/GHSA-587h-7wmj-h5pm)、[GHSA-698v-4r3x-3vcv](https://github.com/vitejs/launch-editor/security/advisories/GHSA-698v-4r3x-3vcv)、[GHSA-r825-w8mm-5pxw](https://github.com/vitejs/launch-editor/security/advisories/GHSA-r825-w8mm-5pxw) | GitHub公開監査メタデータでは3件ともVite 8.2.0〜8.2.3が該当、初回修正版は8.2.4。Viteの[更新履歴](https://github.com/vitejs/vite/blob/v8.2.4/packages/vite/CHANGELOG.md)と[バンドル元のmanifest](https://github.com/vitejs/vite/blob/v8.2.4/packages/vite/package.json)が内包するLaunch Editor 2.14.2への更新を裏づける。独立した `launch-editor` は前後のlockfileにない。 |
| Viteの [GHSA-9jrq-w75r-8gcw](https://github.com/vitejs/vite/security/advisories/GHSA-9jrq-w75r-8gcw)、[GHSA-rq7h-c2jc-7f22](https://github.com/vitejs/vite/security/advisories/GHSA-rq7h-c2jc-7f22)、[GHSA-vfpm-58rq-9qcg](https://github.com/vitejs/vite/security/advisories/GHSA-vfpm-58rq-9qcg) | 3件ともVite 8.2.0〜8.2.3が該当、初回修正版は8.2.4。更新履歴のHTML変換とdev serverの修正に対応。 |
| 追加照合の [GHSA-p4f5-76q4-ffq7](https://github.com/vitejs/vite/security/advisories/GHSA-p4f5-76q4-ffq7) | 上流ではCritical。Vite 8.2.0〜8.2.4が該当し初回修正版は8.2.5、Rolldown 1.2.17以降の修正を使用。TASK-040と今回のnpm監査には掲載されなかった。候補8.2.6は上流の影響範囲外で、公開manifestはRolldown `~1.2.18` を要求し、使用版は1.2.19。 |

選択肢は現状維持、既知6件だけを除く8.2.4、一次資料の追加告知も満たす8.2系最小版。現状維持は未修正のため不採用。8.2.4は追加告知の影響範囲に入るため不採用。Gitタグはあっても `npm view vite@8.2.5 version` は E404 で、`npm view 'vite@8.2' version --json` の安定版一覧は 8.2.0、8.2.1、8.2.2、8.2.4、8.2.6。選択は **8.2.1 → 8.2.6**。8.2.6を完全固定し、更新時の別minorへの流入を防ぐ。対象外の別minorや他の直接依存、override、一括audit fix、攻撃再現は使わない。[Vite 8.2.6のリリース](https://github.com/vitejs/vite/releases/tag/v8.2.6)

## lockfileと監査

- lockfileのGit blobは基準 `0d7b8ba0ff954d08174ff26207fbc21b3d1b6408`、候補 `dc18028fe01f0a470d69a12d01ebc46e4e96187b`。SHA-256は基準 `a0c185d19e2d09f80bc78f37291ed2f49bbb249fccca7dcdb05d5392893ce91d`、候補 `12d410ef19b831f43f6bce0c88d46d0c4154fad49184100c06e33a135b9f245d`。
- 直接依存はViteのみ。Vite配下でRolldown 1.2.3→1.2.19、関連のネイティブbinding・型・pluginutilsと、追加の任意プラットフォーム/WASM依存が変化。追加の `@emnapi/*`、`@napi-rs/wasm-runtime`、`@tybys/wasm-util`、`tslib` はRolldownの任意bindingからたどれる。Windowsではネイティブbindingを使用。Vitestとsinglefileプラグインからのpeerは同じViteに解決し、パッケージ版自体は不変。
- npm監査は **14→13件**（高3→2、中11→11）。ツリー上の警告項目としてViteだけが消え、個別advisoryは **13→7件**（TASK-040のVite 6件が消失）。その他13項目の監査レコードは同一。追加照合1件は監査の減少数に含めない。

| 残る直接の警告 | 経路、根拠、次の手 |
| --- | --- |
| source-map-js 1.2.1（高） | Vite → PostCSS 8.5.26 → source-map-js。Viteのパッチだけではlockの解決値は変わらない。[修正版1.2.2](https://github.com/7rulnik/source-map-js/releases/tag/v1.2.2)を別TASKで対象にし、PostCSSの許容範囲内の再解決とCSSビルド差分を検証する。 |
| brace-expansion 5.0.9（高）と minimatch 10.2.6（中） | ESLint／typescript-eslint → minimatch → brace-expansion。[brace-expansion 3件](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr)と[minimatch](https://github.com/advisories/GHSA-g3hv-75wg-m249)はViteの依存経路外。lint用依存の別TASKで上流修正版への経路を確認する。 |
| Vitest / @vitest/mocker 4.1.10（中） | Vitest → @vitest/mocker。[GHSA-82fw-gwwq-j7x9](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) はVitest本体とmockerの両方、[GHSA-qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8) はmockerに該当。同一GHSAは重複計上しない。Vitestを更新する別TASKで修正版とmock回帰を照合する。 |

13項目のうち、上の5パッケージには個別advisoryが紐づく。Vitestの1項目は本体への直接該当とmockerからの波及の両方を含む。他の8項目はESLint系依存からの波及のみ。すべての個別IDは候補監査JSONに保持。配布HTMLへの警告混入を依存種別だけで推定せず、製品ソース・依存経路・出力とオフライン試験を照合した。

## launcherと動作

- root HTMLは322,314→322,281バイト、Git blob `b03b32ce4a60a4d549c892d17322002fc9fd7a6f` → `5f48d263c1f9a155ce12fb7bf6b9c50d49875b02`。候補SHA-256 `f15628e98439d4e591421a73d6b5c64d720064213684db3651b82582779e0182`。
- 単一inline module scriptの中身を除くと全文バイト一致。CSS 16,400バイトも不変。両JSを同じPrettierで展開すると5箇所だけで、配列分岐の早期returnの除去、プレビュー・通勤表示の条件演算子化、対象者選択の同値な論理条件の反転2箇所。差分はバンドラーの最適化由来。ソース・製品仕様・保存契約・試験・CI定義・規定に差分なし。基準と候補でビルドを反復し、各root HTMLと `dist/index.html` のバイト一致を `verify:launcher` で確認。
- Windowsの隔離ブラウザーで、実際にブラウザーが下ろした合成JSONを復元。異なるパスの保存分離、取消、再読込、移行と自動退避、失敗時の保全を既存portable suiteで検査した。ページ計測の通信・コンソール・ページエラーは各0。OS／ブラウザー背景通信の監査とはしない。
- Projectの手動CI推奨パスに該当するが、必須のmerge_checkはローカルで実施。現行CIはdispatchのみで起動許可は別、正式な手動CIは未起動。正式な通常プロファイル起動・本人の手動試用は不要で未実施。必要な製品起動は候補のroot HTMLを隔離環境で試験する範囲に限った。
