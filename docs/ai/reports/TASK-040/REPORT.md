# TASK-040 依存監査の棚卸しと配布影響の記録

[タスク](../../tasks/TASK-040.md) · [監査JSON](npm-audit-2026-11-29.json) · [検査証跡](verification.txt)

## 採取条件

- 対象: `Osato-Gasu/Personal-Finance-Planner`。基準SHA `277a730ac0bfe1e869732192bc1a8d779236581a`（GitHub Main、`git ls-remote origin refs/heads/main` と一致）。本TASK専用の隔離作業領域（別worktree・枝 `local/TASK-040`）で採取し、ローカルのmain・既存枝・他のworktreeは不変。
- lockfile: `package-lock.json` — blob `0d7b8ba0ff954d08174ff26207fbc21b3d1b6408`、SHA-256 `a0c185d19e2d09f80bc78f37291ed2f49bbb249fccca7dcdb05d5392893ce91d`、85,128バイト。`npm ci` は成功し、`package.json`・`package-lock.json` ともgit差分なし。
- 実行環境: Windows、Node.js 24.19.0（`.nvmrc` は24）、npm 11.17.0。
- 監査日: 2026-11-29（JST。`npm audit --json` の採取は20:55 JST。npmレジストリのアドバイザリDB照会時点）。
- 前回記録との比較: `package.json`・`package-lock.json` は TASK-032 の候補 `0bc0e9630ea63d56da5568cc8527b31927012e79` と完全一致（`git diff 0bc0e963...HEAD -- package.json package-lock.json` は空）。TASK-033 の完了記録も同じ件数（中11・高3）を報告済み。

## 現行件数

**14件（moderate 11／high 3／low 0／critical 0／info 0）**。TASK-032（2026-11-29、moderate 11／high 3）と同じ件数。

- 二重計上の扱い: TASK-032/033 の監査記録は手動CI・規定更新の**従属記録**であり、依存を変えた上での再計上ではない（依存不変のままの同一状態の確認）。npm監査の「14件」は脆弱なパッケージ版が置かれる**ツリー上の位置**の件数（直接5＋間接9）。個別のadvisory（GHSA）は**13件**で、本報告はこの単位で列挙する。

## 脆弱パッケージ（5種）と依存経路

| パッケージ | 導入版 | 脆弱範囲 | 重大度 | advisory数 | 依存経路（`npm ls` 実測） | 使用場面 | 分類 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| vite | 8.2.1（直接devDep） | 8.2.0–8.2.3 | high | 6 | devDependencies → node_modules/vite | `npm run dev`（開発サーバー）・`vite build`（ビルド）・vitestの実行基盤 | 開発・ビルド・CI限定 |
| brace-expansion | 5.0.9（間接） | 4.0.0–5.0.11 | high | 3 | eslint → minimatch@10.2.6 → brace-expansion、typescript-eslint → @typescript-eslint/typescript-estree → minimatch（重複排除）→ brace-expansion | lint（glob・ブレース展開） | 開発・CI限定 |
| source-map-js | 1.2.1（間接） | 1.0.0–1.2.1 | high | 1 | vite → postcss@8.5.26 → source-map-js | `vite build` のCSS処理 | 開発・ビルド・CI限定 |
| minimatch | 10.2.6（間接） | 7.0.0–11.0.0 | moderate | 1 | eslint → minimatch、eslint → @eslint/config-array → minimatch、typescript-eslint → @typescript-eslint/typescript-estree → minimatch | lint | 開発・CI限定 |
| @vitest/mocker | 4.1.10（間接） | 4.1.11以下 | moderate | 2 | vitest@4.1.10 → @vitest/mocker | `npm test`（vitest）とCIの試験step | 開発・CI試験限定 |

## 個別advisory（13件）

**A. vite（6件）**

| GHSA | タイトル（要旨） | 重大度 |
| --- | --- | --- |
| GHSA-587h-7wmj-h5pm | launch-editor: `fs.existsSync()` の存在チェックをWindowsで回避できる | high |
| GHSA-698v-4r3x-3vcv | launch-editor: `escapeCmdArgs()` がWindowsで `%` をエスケープしない | moderate |
| GHSA-r825-w8mm-5pxw | launch-editor: エディタCLIフラグの誤解釈で一部エディタで任意コマンド実行 | moderate |
| GHSA-9jrq-w75r-8gcw | Vite: 独自middleware経由のクロスオリジンscript実行 | low |
| GHSA-rq7h-c2jc-7f22 | Vite: 非Windowsでプロジェクトパスがシステムパスと一致すると `server.fs.allow` 外のファイルが配信される | moderate |
| GHSA-vfpm-58rq-9qcg | Vite: `server.fs` 外ファイルの先頭4バイトが `?vite-wasm-instance` で露出 | moderate |

備考: launch-editor冠の3件はnpm監査DB上 **vite本体**（range `>=8.2.0 <=8.2.3`）に紐づいて報告される。lockfile・node_modulesに `launch-editor` は存在しない（`npm ls launch-editor` は空）。紐づけの内訳は未確認（後述）。

**B. brace-expansion（3件、いずれもhigh）**: GHSA-q2hr-2g5m-vwhr（`{a},b}` 書換えの二次時間展開によるCPU DoS）、GHSA-qhr7-859c-m2p7（ネストしたブレース群の再帰でスタック枯渇）、GHSA-6j4f-fj2g-mc7p（`parseCommaParts` の再帰でスタック枯渇）。

**C. source-map-js（1件、high）**: GHSA-68fv-2mgg-jv7q（indexed source-map section offset によるイベントループDoS）。

**D. minimatch（1件、moderate）**: GHSA-g3hv-75wg-m249（globparts増幅によるDoS）。

**E. @vitest/mocker（2件、いずれもmoderate）**: GHSA-82fw-gwwq-j7x9（redirect mock経由のパストラバーサル／任意ファイル読取り）、GHSA-qxg6-89mg-rqv8（認証なしのmanual mock登録によるコード注入）。

**間接9項目**: vitest、eslint、typescript-eslint、@eslint/config-array、@typescript-eslint/typescript-estree・parser・type-utils・utils・eslint-plugin は上記の脆弱版に依存するための項目（脆弱コードの追加なし）。npm件数14 = 直接5 + 間接9。重大度の内訳: high 3（vite・brace-expansion・source-map-js）、moderate 11（@vitest/mocker・minimatch＋間接9）。

## 配布HTMLへの影響

**結論: 0件。14件すべて「開発・ビルド・CI限定」。配布HTML（`Personal-Finance-Planner.html`）に5種のいずれも含まれない。判定不能は0件。**

根拠（devDependenciesにあることだけでなく、依存経路とビルド出力で確認）:

1. `package.json` に実行時 `dependencies` が存在しない。9個のdevDependencies（@eslint/js、eslint、playwright-core、prettier、typescript、typescript-eslint、vite、vite-plugin-singlefile、vitest）は全部ビルド・試験・lint用ツール。
2. `src/**` にnode_modulesからのbare importがゼロ（全importが `./`・`../` の相対指定のみ）。`vite.config.ts` は `vite-plugin-singlefile` で `src/main.ts` 起点のバンドルを単一HTMLへ圧入する。バンドルはsrcの作者コードとビルド時のランタイム断片のみ。
3. 配布HTML（blob `b03b32ce4a60a4d549c892d17322002fc9fd7a6f`、322,314バイト。`verify:launcher` の鮮度比較PASS＝現行srcからの再ビルドとバイト一致）のトークン照合: `brace-expansion`・`minimatch`・`source-map-js`・`postcss`・`@vitest/mocker`・`vitest`・`launch-editor`・`rolldown`・`vite-plugin`・`eslint` の10語が**すべて0件**。
4. advisory本文の対象機能（dev server・エディタ起動・テストランナーのmock登録・glob展開・source map処理）は、HTTPサーバー・Node・外部通信なしで動くfile://単一HTMLの製品に存在しない。

## 修正要否・推奨順（本TASKでは実施しない）

- 配布物への影響0件のため、製品の緊急修正は**不要**。依存更新は別TASKとし、その着手時にレビュー要否を再判定する。本TASKでは `npm audit fix`・版更新・CI起動を実行していない（禁止事項）。
- npm監査の `fixAvailable` は14項目すべて `true`（semver範囲内の修正があるという監査DBの報告）。具体的な修正版と副作用は未確認。
- 推奨順（依存更新TASKの候補順）:
  1. **vite** 8.2.1 → 8.2.4以降（直接devDep、6 advisory。Windowsのローカルで `npm run dev` を使う場合のlaunch-editor 2件を含む。high 1件はGHSA-587h）。
  2. **vitest** 4.1.10 → 4.1.11以降の修正版（直接devDep、@vitest/mockerの2 advisoryを解消）。
  3. **eslint／typescript-eslint** の更新（minimatch 7.0.0–11.0.0 と brace-expansion 4.0.0–5.0.11 を含むツリーの解消。間接依存のため、更新版の依存ツリーで解消するかを更新TASKで確認）。
  4. **source-map-js** はvite → postcssの下位。vite更新で新しいpostcssが入る場合を除き、残存を更新TASKで確認。
- 理由: 直接devDepの更新で解消する項目が多く（vite 6＋vitest 2）、間接項目は上位更新に従属する。上から順に依存を下って残りを確認する。

## 未確認

- 攻撃の再現・実証は本TASKでは実施していない（禁止事項）。影響評価は監査内容・依存経路・使用場面からの推定。
- 修正版の具体的なバージョン・組み合わせ・更新時の差分（依存更新TASKで確認）。
- launch-editor冠advisoryがvite本体に紐づく理由（npm監査DB表示のまま。lockfile・node_modulesにlaunch-editorは不在）。
- `npm run dev`（開発サーバー）の実際の使用状況（製品はfile://配布で不要だが、開発時に使う可能性がある）。
- 監査DBは日々変動する。本記録は2026-11-29の照会時点。次回の棚卸しで再比較する。

## 非該当と整理

- **正式な製品起動・ブラウザー試用・手動CI: 非該当**（記録だけの変更）。`ci_skip_paths`（`docs/**` ほか）によりCIは起動しない。merge_checkはローカルでPASS（`verify:launcher` の鮮度比較を含む）。
- 実データ・実プロファイル・実ブラウザー操作なし。公開・配布なし。
- 製品・依存・配布HTML・CI・規定の不変: `git diff --name-only <基準SHA>` が `docs/ai/tasks/TASK-040.md` と `docs/ai/reports/TASK-040/**` のみ（差分検査で確認）。`git diff --check` は空。
- 文書検査: `tools/validate-ai-governance.ps1` をPowerShell 7.7.0とWindows PowerShell 5.1の両方でPASS（[検査証跡](verification.txt)）。
- 統合後: Mainから本報告へ辿れることを確認する。本TASKの専用作業領域（worktreeとローカル枝 `local/TASK-040`）だけを片付け、リモートの作業枝は既存TASKの前例どおり保持する。

## 選択肢／採った案／理由

- **監査採取は `npm ci` 後の実測ツリー＋lockfile基準の `npm audit`（--json保存）。** TASK-032/033と同じ条件下で比較でき、依存経路の根拠を実ツリー（`npm ls`）で取れるから。
- **分類は「devDependenciesだから配布外」にしない。** 依存経路・srcのimport照合・配布HTMLのトークン照合・鮮度PASSの4点で判定した。判定不能0件。
- **記録方式はTASK-038/039の「記録のみ・通常PR1本」の前例。** 証拠保存はTASK-032の前例どおり `docs/ai/reports/` 配下（TASK-039は証拠が不要のため新設しなかった。本TASKはJSONと検査証跡を残すため新設）。
- **採番はTASK-040。** 専用の棚卸しTASKは未存在。TASK-032（手動CIのAction更新）とTASK-033（規定反映）の監査記録は従属記録。TASK-034は履歴上未使用、TASK-036はMainに文書がなく `local/TASK-036` 枝の打ち切り調査としてTASK-037の記録から参照される（読取りのみ）。開いているPRなし（全29件MERGED）。
