---
schema: 1
id: TASK-085
title: "返済計画の通常返済上書きを行の順で変えない"
kind: fix
status: DONE
mode: strict
risk: normal
owner:
branch: work/TASK-085
touches_paths: ["src/modules/overview/repayment-view.ts","tests/repayment-browser.ts","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-085.md"]
verification: PASS
runtime: PASS
ci: FAIL
next_action: "開発PCの Main 版バッジ後確認（運航）"
shared:
---

# TASK-085｜返済計画の通常返済上書きを行の順で変えない

- 優先 1（独立。先行TASKの完了は不要）。対象 Personal-Finance-Planner main `c259d2b027d6474641abf37c6dcb4c6aac580121`。
- 共通規定の読取版：ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の AGENTS.md・RULES.md。開始済みTASKと既存条件は変更しない。
- 合成データのみ。製品変更の着手、統合、配備はこの起票の対象外。着手GOと発注は運航側。確認は変更箇所を対象とし、15分目安・1回50分上限。Windows実機の対象確認は所定の隔離 VM と Edge の file://、端末の手配は運航で照合する。
- 既存 TASK-072・083・084 の後確認は対象外。

## 現象と根拠
`src/modules/overview/repayment-view.ts:343,440–453`。同じ借入先・同じ年月の通常返済上書きに、空欄1行と12,000円1行を置くと、空欄が先なら計算でき、12,000円が先なら重複エラーになる。チェックは既に格納済みの値に対して行うが、空欄は格納しないため。0円でも前後で結果が変わる。main の当該ループを取り出し合成入力で差を確認（ブラウザー実行ではない）。TASK-051 の「空＝既定、明示0＝0／変更する項目だけ上書き」に合わせる。TASK-055の入力ステップと、TASK-079の完済後追加返済は別件。

## 受入と確認
- 同一借入先・年月では、空欄は通常返済額の指定として数えない。空欄しかなければ既定、明示額が1件なら順序によらずその額、明示額が2件なら順序と値によらず既存の重複エラー。明示0円は1件の指定として扱う。
- 対象は「通常返済の月額上書き」の画面側の読取り。利息・充当の式、月別収支の上書き、初期残高、保存仕様、既存の借入先の参照検証は変更しない。別借入先・別年月の有効な設定を拒否しない。
- 合成の対象ブラウザー回帰で空欄＋正額と空欄＋0を両順序で入力し、当月の通常返済結果が一致し、翌月に既定額へ戻ることを確認する。空欄のみ、正額＋0の重複、別借入先／年月を対照。試算で台帳を書き換えない。
- 独立実装レビュー要。空欄／0／重複の解釈と、画面から試算に渡す額に範囲を絞る。

## 実装の着手（2026-12-12）

- 固定記録は `26860d93e86deb75080253b2158239579168e773` の TASK-085。独立設計レビュー Astra／Medium の必須指摘は0件（着手依頼）。固定記録の親と着手時 Main はともに `c259d2b027d6474641abf37c6dcb4c6aac580121`。適用版と最新読取版は ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。
- 通常返済上書きは金額のある行だけを重複判定の対象にする。試算画面で空欄と明示0円を区別し、翌月の既定額、別の借入先・月、借入先の参照検証および台帳の無変更を確認する。
- 担当セッション方式。ノートPCの登録作業ルート配下の TASK 専用 checkout・tmp・evidence を使用する。合成データによる自動試験、専用バッジ（Windows 隔離 VM とノートPC、各段階の合成 Edge 保存領域）、試験済み候補の独立実装レビューを行う。レビューは空欄／0円／重複と試算へ渡す額を対象に、担当が `codex exec -m gpt-6.2-astra -c model_reasoning_effort=medium -s read-only --ephemeral` で起動する。
- 2026-12-12 の着手 GO と判断委任に基づき、ノートPCの担当セッションが実装・試験・レビューの手配を行い、機械門の合格後に同端末の認証で push、PR 作成、Main 統合、統合後確認および DONE 記録 PR の統合を行う。開発PCの Main 版バッジは後確認 TODO。CI の決着は運航側で確認する。統合後確認が完了し、証拠を保全してから、専用の起動・試験資源を撤収する。

## 候補の試験と独立実装レビュー（2026-12-12）

- 候補 `aa57ced8769660348a4e94282d968056abcf4c96`（tree `1adb795aaab881b56df96aa02b79aef3a7e3451f`）｜担当セッション｜対象試験・独立レビュー・両環境での開発版と最新版バッジ合格｜製品修正枠の消費なし。配布 HTML の SHA-256 は `eddbae92842b15fabd53b2ec1af54fe6e4e401a4744455c5ee86401de1d5b975`。
- `npm test -- tests/repayment.test.ts tests/overview.test.ts` は2ファイル41件、`npm test` は42ファイル885件合格。両方と `npm run typecheck`、`npm run lint`、`npm run format:check`、`npm run verify:launcher`、`git diff --check c259d2b027d6474641abf37c6dcb4c6aac580121 HEAD` は終了0。
- 試験済み候補を `codex exec -m gpt-6.2-astra -c model_reasoning_effort=medium -s read-only --ephemeral` で独立レビュー。終了0、APPROVED、必須指摘0件。空欄／0円／重複、試算への受渡し、借入先の参照および保存境界を確認した。任意指摘1件は試験原票の先頭にも候補 SHA を記すこと。候補試験の SHA は実行時の HEAD 履歴と照合し、統合後試験の原票には完全 SHA を記載した。
- ノートPC（PCN-HN2402）と Windows 隔離 VM（WINGUEST、QEMU＋WHPX）で開発版とリモート取得済み最新版の TASK 専用バッジを起動した。実際の Edge 158.0.4370.61 のプロセス、`file://` の配布 HTML の SHA-256、返済計画画面、段階別の新規 `edge-synthetic` プロファイルと合成台帳の作成を照合した。空欄のみは40,000円、空欄＋12,000円と空欄＋0円は両順序で明示額、翌月は40,000円。正額と0円の両順序・同額2件は既存の重複エラー。別借入先・年月の受理と空欄行の借入先参照検証、台帳の前後一致と書込み0件を含め、各環境・各段階で12件合格、終了0。ノートPCの開発版と VM の最新版の初回は起動・操作の確認後に終了待ちがタイムアウトした。専用起動のバックグラウンドモードと終了待ち時間を調整し、同一候補・新規合成プロファイルで再実行して終了0を確認した。

## Main 統合と統合後確認（2026-12-12）

- [製品 PR #114](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/114) を検証済み head に固定して統合。統合 SHA は `90d45ed528cbafee6935059ad64645481b95f8fa`。第1親は基準 Main、第2親は試験済み候補で、統合 tree は候補と同一。
- 統合 SHA をリモート Main から取得し、両環境の専用 Main 版バッジで同じ成果物・画面・新規の合成保存領域および代表操作を照合した。各12件合格、終了0。統合 SHA の `npm test -- tests/repayment.test.ts tests/overview.test.ts` も41件合格、終了0。
- 共通規定の適用版と正式試験・独立レビュー・統合時の読取版は `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。
- ガバナンスのローカル事前診断は基準と候補で既存の前付け診断が各98件、終了1、新規診断0件。正式 Governance CI は DONE 記録統合後に製品候補 SHA を指定して起動し、決着確認は運航側で行う。
- **後確認 TODO**。開発PC（DESKTOP-R3V088N）は T3 到達不能。Main 版バッジの起動、対象版・画面・保存先・代表操作の確認は運航側で別途実施する。

## Governance CI の失敗内訳（2026-12-12）

- [候補 CI 48916103716 の失敗ステップ](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/48916103716/job/150443378438#step:5:1) は候補 `aa57ced8769660348a4e94282d968056abcf4c96` の SHA 照合後、`Validate governance (PowerShell 7)` で既存 TASK の前付け診断98件を出力し、終了1。後続の製品試験はスキップされたため、CI の記録は FAIL。
- 統合前 Main `c259d2b027d6474641abf37c6dcb4c6aac580121` のアーカイブを同じ検査スクリプトでローカル再実行した結果も98件、終了1。[先行 CI 48911670193](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/48911670193/job/150428340275#step:5:1) の98件とも一致した。ログの接頭部を除き、TASK のパスを含む診断全文を出現回数込みで比較し、追加0件・欠落0件を確認。原票と比較結果は TASK 専用の証拠領域に保全した。
- 今回の差分はこの記録のみ。開発PC（DESKTOP-R3V088N）は運航側でも T3 HTTP 530 が続いているため、Main 版バッジは後確認 TODO。適用版・再確認時の読取版はいずれも ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。
