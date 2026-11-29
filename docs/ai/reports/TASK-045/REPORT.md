# TASK-045 検証記録

## 選択肢／採った案／理由

既存範囲内でnpmに対象だけを再解決させる、依存宣言／overridesで強制する、ビルド依存群を更新する、見送る、の選択肢を比較。既存範囲内の再解決を採用した。Vite `8.2.6` → PostCSS `8.5.26` → `source-map-js ^1.2.1` が既に `1.2.2` を許容し、指定の修正版で対象告知を解消できる。宣言・親依存・製品の変更は不要。範囲を広げる案は採用しない。

[GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q)、[上流の1.2.2](https://github.com/7rulnik/source-map-js/releases/tag/v1.2.2)、[npmレジストリの公開メタデータ](https://registry.npmjs.org/source-map-js/1.2.2)を照合した。npm 11.17.0の `npm update source-map-js --package-lock-only --ignore-scripts --no-audit --before=2026-11-18T19:36:48.000Z` で、指定版を公開済みとし、より後のパッチを選ばない時刻を使用（1.2.2公開は2026-09-30T14:08:09.382Z、1.2.3公開は2026-11-18T19:36:48.278Z）。生成差分は既存lockfileエントリの `version`・`resolved`・`integrity` のみ。レジストリのtarball／integrityと一致した。

## 基準・候補の照合

| 項目 | 基準 | 候補 |
| --- | --- | --- |
| SHA | `e6bf0713ca018dfc6ac2da527c644c5a59a62d61` | `3e6da427c27956e7ebe3e7a2ab3459a73458be0e` |
| Windows／Node／npm | Node 24.19.0、npm 11.17.0 | 同一環境 |
| クリーンな `npm ci --no-audit` | PASS、137パッケージ | PASS、137パッケージ |
| `npm ls --all --json` | [基準JSON](tree-baseline.json)、対象1.2.1 | [候補JSON](tree-candidate.json)、対象1.2.2 |
| `npm audit --json` | [基準JSON](audit-baseline.json)、高2／中11 | [候補JSON](audit-candidate.json)、高1／中11 |

依存木の全比較で対象の版／tarball以外は一致。告知の差は対象1件の消失のみ。他の6告知と残存パッケージ監査行は維持。生JSONでは、依存不変のtypescript-eslint系で、npmの派生 `effects` が一つの逆参照を `utils` から `type-utils` に付け替えている。告知（`via`）、対象ノード、重大度、残件数、実依存経路には新規差分なし。[比較出力](audit-tree-comparison.txt)参照。監査はゼロではない。

### 同一候補の試験と独立レビュー

- 候補tree `75d586ec50041337ac0f2ae4ff4ab3a733a71230`、lockfile blob `683db1e375cc6bf3df73f034e80c4fa76a5f303f`。[ローカル確認記録](local-verification.txt)と[launcher出力](launcher.txt)を参照。基準との差分検査、型、lint、整形、全610テスト、launcher鮮度はすべてPASS。個別の rules 69、NISA 68、iDeCo 86、overview 28もPASS。
- root HTMLは基準と候補のblob `5f48d263c1f9a155ce12fb7bf6b9c50d49875b02` が同一。生成distとバイト一致、322281バイト、SHA-256 `f15628e98439d4e591421a73d6b5c64d720064213684db3651b82582779e0182`。root HTMLを更新していない。
- Windowsの別担当（GPT-6.1 Terra／Medium）が同じ候補で既存のportableランナーを `PORTABLE_BROWSER_CHANNEL=msedge` と `chrome` で個別に起動。先に読み取り専用の `verify:launcher` でdistを生成したため、ローカルではrootへ同期するnpmラッパーを使わず同じrunnerを直接実行した。[Edge](portable-msedge.txt)／[Chrome](portable-chrome.txt) とも exit 0。隔離された `file://` で合成JSONの実ダウンロード・復元、handoff、保存分離・保全を確認。ページに計測した通信・コンソール・ページエラーはすべて0であり、OS／ブラウザー背景通信の監査ではない。
- 独立実装レビュー第1回（読み取り専用 GPT-6.2 Astra／Medium）は試験済みSHA `3e6da427c27956e7ebe3e7a2ab3459a73458be0e`／tree `75d586ec50041337ac0f2ae4ff4ab3a733a71230` に **APPROVED**。候補・依存／告知・HTML・Edge／Chromeの保存済み証拠を独立照合。必須指摘・緩和なし。再ビルド・ブラウザー再実行・CIはレビューでは行わず、自力修正・修正支援枠は未消化。
- 通常バッジ起動、実データ、本人試用は非該当。Projectの「新規開発（ai-dev-workflow）」「実機確認が必要な範囲（USER）」「完了と公開」とDEV-01/05の本人試用・本番確認の区分を適用。配布HTMLが基準と同一で、起動入口・保存・計算に仕様変更なし。依頼のWindows実機回帰は隔離 `file://` の合成データで満たす。

## Main統合と対象SHAの手動CI

- [実装PR #38](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/38) は通常PR、headは試験・レビュー済みSHA。GitHub Mainのbranch rulesは空、branch protectionなし、PR必須status check／review設定なし。Project merge_checkとDEV-04を満たしたうえで、mergeable、基準からの後退0、差分1ファイルを確認し通常マージした。
- 実装統合SHA `0640ee46266f1e781955e683f337979104449778` が取得・リモートMainと一致。第1親は基準、第2親は候補、tree `75d586ec50041337ac0f2ae4ff4ab3a733a71230` は候補と同一。`git diff` は候補→実装統合で差分0。TASK-042〜044、CI定義、root HTML不変。

- [手動CI 46269303385](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46269303385)・[governance job 141366363560](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46269303385/job/141366363560)。適格な既存実行は起動直前0件。既存 `ci.yml` の `workflow_dispatch` を `main` に1回だけ実行。事後検索も1件・`run_attempt=1`、最終 **PASS**（2026-11-29 13:47:19–13:56:20 UTC）。記録PR用のdispatchや再実行はしない。
- input `candidate_sha`、実行APIの `head_sha`、checkoutの `git log -1 --format=%H` の出力がすべて `0640ee46266f1e781955e683f337979104449778`。`Exact candidate SHA guard` が実checkoutとの比較でPASS。[CI APIと選択ログの証跡](ci-verification.txt)。

| 工程 | 結果 |
| --- | --- |
| checkout・SHAガード（1–3） | PASS |
| TASK-001候補境界（4） | 非該当。対象ブランチではなく条件どおり skipped |
| PowerShell 7（5–8）／Windows PowerShell 5.1（9–12） | PASS。SharedSync契約は各59件 |
| Node、依存導入、型、lint、整形、全体・個別試験、build（13–23） | PASS。Node v24.22.3、全610件 |
| root HTML（24） | PASS。鮮度検査322281バイト |
| 両PowerShellの完了自動化（25–26） | PASS |
| 最後のportable（27） | PASS。Edge 158.0.4370.33、`file://` の合成JSONダウンロード・復元、実行時通信・コンソール・ページエラー各0 |
| 後処理（53–55） | PASS |

FAILなし、未到達なし。非該当はstep 4のみ。上記は実装統合SHAの実行であり、基準・別SHA・ローカル結果による補完なし。
