# TASK-047 検証・統合記録

## 更新範囲と監査

- 基準は c6d821259bff65152a8e8272804bfed08ab95e7e。試験済み候補は 93789a429c47a4d07589e8a8539a8d8b3c2d6200、tree は 7c144beea00006454c60f995bcf03592722bf4da。GitHub Main の入口・PROJECT・TASK・BACKLOG と枝・PR・稼働を照合し、現行の共通規定直接適用経路を採用。旧ローカル Main と既存作業枝は変更していない。着手・正式試験・レビュー・実装統合の区切りで共通 main と両文書の blob、Project の基準を照合。
- minimatch 10.2.6 の ^5.0.8 の範囲で、lockfile の node_modules/brace-expansion だけを 5.0.9 から 5.0.12 に再解決。差分は version・resolved・integrity の3項目。既存の balanced-match 範囲・ライセンス・Node 条件は同じ。配布URLと SHA-512 を npm レジストリメタデータ・実 tarball・lockfile で照合。[レジストリと上流告知](registry.txt)／[上流 v5.0.12 タグ](https://github.com/juliangruber/brace-expansion/tree/v5.0.12)。
- Windows、Node.js 24.19.0、npm 11.17.0。基準・候補とも npm ci --no-audit 合格。実依存木は対象の版・解決先以外同じ。[基準ツリー](baseline-tree.json)／[候補ツリー](candidate-tree.json)／[比較](comparison.txt)。
- [GHSA-6j4f-fj2g-mc7p](https://github.com/advisories/GHSA-6j4f-fj2g-mc7p)（5系初回修正版 5.0.10）、[GHSA-qhr7-859c-m2p7](https://github.com/advisories/GHSA-qhr7-859c-m2p7)（5.0.11）、[GHSA-q2hr-2g5m-vwhr](https://github.com/advisories/GHSA-q2hr-2g5m-vwhr)（5.0.12）は、当日の GitHub Advisory Database の範囲と照合。すべて 5.0.9 の基準で検出、5.0.12 の候補で消失。新規告知 ID は0件。[基準監査](baseline-audit.json)／[候補監査](candidate-audit.json)。
- npm 監査集計は基準10項目（中9、高1）→ 候補9項目（中9、高0）。残存のため両方とも audit exit 1。minimatch 自身の [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) は別件として残存。修正に必要な minimatch の版は本 TASK の範囲外。package.json・他依存・製品・設定・固定試験・CI に差分なし。audit fix、一括更新、攻撃再現なし。

## 試験と独立レビュー

- merge_check全6項目は基準・候補ともPASS。typecheck、lint、format:check、npm test、verify:launcher、git diff --check の終了値は0。[基準終了値](baseline-exit-codes.txt)／[候補終了値](candidate-exit-codes.txt)。固定の通常試験は両側28ファイル610件すべて合格。[基準試験](baseline-test.txt)／[候補試験](candidate-test.txt)。
- lint の既存コマンド・設定ファイルは不変。実行対象82件の相対ファイル一覧と診断結果（0件）が一致。代表4ファイルの --print-config は各 worktree に対応する tsconfigRootDir を正規化して一致。型付き設定でのインメモリ検出確認にも、既存の prefer-const が同一の診断を返した。[候補 lint](candidate-lint.json)／[検出確認](candidate-lint-sentinel.json)／[比較](comparison.txt)。製品・試験のソースに検出用の変更なし。
- root HTMLの鮮度PASS。基準・候補の root HTML と再生成 dist/index.html の4点は全て322,281バイトで同一。SHA-256 は f15628e98439d4e591421a73d6b5c64d720064213684db3651b82582779e0182。[基準](baseline-html-hashes.txt)／[候補](candidate-html-hashes.txt)。
- 試験済み候補を別担当の GPT-6.1 Terra で隔離実機確認。[Edge 158.0.4370.45](portable-msedge.txt) と [Chrome 158.0.8127.38](portable-chrome.txt) はどちらも exit 0。通常プロファイルや実データを使わず、file:// の代表6経路と合成JSONの実ダウンロード・保存・復元に合格。記録されたアプリ実行時通信・コンソール・ページエラーは各0。配布物と挙動が不変のため、通常3バッジ「最新版」「レビュー候補」「Main」と本人試用は非該当。
- 独立実装レビュー第1回（読み取り専用 GPT-6.2 Astra）は同一候補 SHA・tree に APPROVED。lockfileの限定、tarballのSHA-512再計算、監査ID別の解消、lintと試験、HTMLと隔離実機ログを照合。必須指摘、緩和、修正・支援枠消化はなし。設計レビューは非該当。

## Main 統合と手動CI

- [実装PR #42](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/42) を候補head固定で通常マージ。実装統合 SHA 5fb00c33c5747c4bd7d79b6332f33fb98e697227 は試験済み候補と同一 tree で差分0。[統合照合](integration.txt)。

- [手動CI 46273916917](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46273916917) は適格な既存実行が0件と確認し、実装統合SHAで1回のみ起動。入力 candidate_sha・実行 head_sha・実checkout はすべて 5fb00c33c5747c4bd7d79b6332f33fb98e697227。run_attempt=1。両PowerShellの工程、Node、28ファイル610件、HTMLの鮮度、最後のEdge portable（合成JSONの実保存・復元）まで合格。TASK-001専用の条件付き工程のみ非該当。必須FAIL・未実施なし。[工程とログ](ci-verification.txt)。記録PRは文書だけで再dispatchしない。
