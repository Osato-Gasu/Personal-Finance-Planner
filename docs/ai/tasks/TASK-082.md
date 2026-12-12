---
schema: 1
id: TASK-082
title: "月末実績の確定履歴を閲覧しても入力中の下書きを失わない"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-082
touches_paths: ["src/modules/month-end/month-end-view.ts","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-082.md"]
verification: PASS
runtime: PASS
ci: FAIL
next_action: "なし"
shared:
---

# TASK-082｜月末実績の確定履歴を閲覧しても入力中の下書きを失わない

## 不具合と根拠

現行 main の静的照合で確認。月末実績で確定版がある月を開き、訂正用の下書きの金額・出所・借入や訂正理由を編集してから、同じ月の「確定版の履歴」で別の版を読むと、未保存の入力が警告なしで消える。保存済み履歴・下書き自体が消えるわけではない。

- [src/modules/month-end/month-end-view.ts:126–147](../../../src/modules/month-end/month-end-view.ts#L126-L147)：履歴の選択が編集欄も含む全体の refresh() を呼ぶ。
- [同 :41–55](../../../src/modules/month-end/month-end-view.ts#L41-L55)、[同 :159–161](../../../src/modules/month-end/month-end-view.ts#L159-L161)、[同 :308–311](../../../src/modules/month-end/month-end-view.ts#L308-L311)：DOM 全体を差し替え、編集値は保存済み下書きまたは最新確定版から作り直し、訂正理由は空欄になる。
- [TASK-052](TASK-052.md) の旧版閲覧と下書き／確定の区別は維持する。TASK-074/075 の横幅・視認性、TASK-076 の旧データ読込状態、TASK-081 の最新バックアップ候補確認とは別。

## 対象・対象外

同じ本人・同じ月の確定版閲覧だけを切り替えたときに、金額・出所・確認状態・借入編集・訂正理由などの現在の未保存編集を保つ。閲覧切替では書き込まず、過去版の値を編集中の下書きにコピーしない。対象月の切替、画面離脱後の未保存編集の復元、保存形式、既存の排他・世代・有効版照合、計算、バックアップ／復元の挙動は変更しない。

## 合格条件・確認方法

合成データで同じ月に Rev1/Rev2 と保存済み下書きを用意。訂正用の編集欄に保存済み下書きと異なる金額・出所・確認状態、借入行と訂正理由を入力する。Rev2 → Rev1 → Rev2 で閲覧値だけが切り替わり、編集値はすべて維持され、閲覧中の永続書込みは 0 件。明示保存でのみ編集内容が反映される。旧版を閲覧したまま訂正を確定しても親は元の最新有効版になる。既存の古い編集の拒否と確定済み履歴の保全を対象試験で確認する。

## 引き渡し

- 共通規定の設計時読取：ai-dev-workflow 524a416efdea6f34da8a3f7facc9dee7134c03f1 の AGENTS.md と RULES.md。既存 TASK の適用版・条件は変更しない。
- 合成データで変更箇所と直接影響を確認（目安15分、1回最長50分）。自動試験はクラウド可。ブラウザーは正規隔離 VM、Windows固有の file://・バッジは Project の承認済み経路。実データ・公開・配備は対象外。
- 独立実装レビュー：要。保存前の入力保全に関わるため、試験済み候補で、閲覧による書込みなしと既存の保存・排他・有効版契約の維持を確認。担当や方式の途中変更は DEV-03。本人の実装 GO・発注・操作ごとの許可は運航側。起票のみで実装・統合・配備は未実施。

## 実装の着手

- 着手解釈：確定版の切替で閲覧欄だけを描画し直す。編集中の値と保存要求の起点を保持し、履歴往復で書込みがなく、明示保存・確定で既存の世代と有効版の照合が働くことを確認する。
- 担当セッション方式。適用版・着手時の最新読取版は ai-dev-workflow `524a416efdea6f34da8a3f7facc9dee7134c03f1` の `AGENTS.md`・`RULES.md`。Project Main と起票コミットの親が一致することを照合し、起票コミット `9954ee07a7a52494a47aed120ddc0e537c13b151` を `work/TASK-082` の開始点とした。
- ローカル Codex（GPT-6.2 Sol／High）が、ノートPCの登録作業ルート配下の専用 checkout・tmp・evidence で実装と自動試験を担当する。Windows ゲストの隔離 Edge では合成入力と永続化後の状態を照合する。独立実装レビューでは、試験済み SHA の保存境界・下書き保全を Codex CLI の GPT-6.2 Astra／Medium（読み取り専用、`--ephemeral`）が確認する。
- 本人決定（2026-12-12）の依頼に基づき、実装・自己検証、隔離 VM の試験、独立レビューの起動を行う。必須判定が揃えば、作業枝への push・PR 作成、Main 統合・統合後確認・DONE 記録 PR の統合まで行う。実データ、配備、公開は対象外。

## 候補と検証（2026-12-12）

- 初回候補 `6d77e67e931063ed572b102908d3a691ff95bc06`（tree `5cfc29e530e5e51dd431aabdf023a2733c9f1349`）｜担当セッション｜製品試験・隔離 VM・独立再レビュー合格｜製品修正枠の消費なし。
- 履歴選択は同じ月の閲覧詳細だけを更新する。対象の編集中の値と編集開始時の世代・最新有効版を保持する。試験では履歴の往復、明示保存、旧版閲覧中の訂正確定、既存の古い編集の拒否と確定履歴の保全を確認した。
- 候補の `npm test -- tests/month-end.test.ts tests/month-end-http-load.test.ts tests/portable-storage.test.ts` は23件、`npm test` は42ファイル881件。両方と `npm run typecheck`、`npm run lint`、`npm run format:check`、`npm run verify:launcher`、`git diff --check origin/main HEAD` は終了0。
- Windows ゲスト（QEMU・WHPX）の隔離 Edge 158.0.4370.61、合成データの `npm run test:portable` は終了0。依存取得の名前解決エラーは、ホストで取得したキャッシュと転送物のハッシュを照合し、ゲストで `npm ci --offline --no-audit --no-fund` を終了0で完了して解消した。候補アーカイブの SHA-256 は `18cf781af1f193ad1f02d2b56d18ff88d625d9abc1aa8400440431bd9e55fac8`、配布HTMLは試験前後とも `c96a926cb3e7d08f0fc3990dd1bb1d3469273b2e546383a1b4708b8a8de035ee`。
- 独立実装レビューは `codex exec -m gpt-6.2-astra -c model_reasoning_effort=medium -s read-only --ephemeral`。初回は CLI 終了0、必須指摘1件。台帳の前後一致だけでは同値の書込みを検出できないため、同一候補の合成データ試験に IndexedDB の書込み呼び出し観測を追加した。既存の製品と試験の各ファイルを保持したまま、専用の補足実行器を使用した。
- Windows ゲストの補足観測 `node task082-write-observation.mjs <候補checkout> <候補SHA>` は終了0。Rev2 → Rev1 → Rev2 の各切替で台帳への書込み呼び出し0件。明示した下書き保存と訂正確定でそれぞれ1件の `put` が発生し、台帳の版が各1進んだ。旧版閲覧中に確定した Rev3 の親は Rev2。独立再レビューは同候補で CLI 終了0、判定 `APPROVED`、必須指摘0件。
- 正式試験とレビューの区切りで共通のリモート Main を再照合し、最新読取と適用版は `524a416efdea6f34da8a3f7facc9dee7134c03f1` の `AGENTS.md`・`RULES.md`。専用の証拠領域にチェック・ポータブル試験・直接観測・独立レビューの原票を保全した。Windows ゲストは通常停止を確認した。

## 反映の停止点

- 共通 DEV-05 の開発版バッジ確認では、push 前に同じ候補の代表操作を自宅PC・ノートPCの両方で確認する。ノートPCの登録済み起動配置と接続中の T3 環境を照合した結果、自宅PCで合成データへ分離した承認済みのバッジ起動経路と実機結果を確認できなかった。ノートPCの TASK-082 開発版バッジも未確認。ゲストの隔離 Edge 試験は完了した。
- 製品候補と原票をローカル `work/TASK-082` に保全した。GitHub Main の照合結果は `ab5d60a0f90ffcc49bf8803fb22433b88b8526bd`。push・PR 作成・Main 統合・DONE 記録は保留。再開地点は同候補の両PCの開発版バッジ確認。

## 起動確認経路の決定と再開（2026-12-12）

- 判断委任（2026-12-12）による本 TASK の経路決定。2026-12-10 の確認・試験の VM 既定と、[ダッシュボード TASK-093](https://github.com/Osato-Gasu/AI-Development-Dashboard/blob/main/docs/ai/tasks/TASK-093.md) の専用 Windows VM とノートPCでの統合後確認を根拠とする。自宅PCは遊び専用で平日昼間は原則停止しており、未push候補を他PC側で確認できないため、開発版の確認先は Windows ゲストとノートPCとする。ゲスト側は同一候補の隔離 Edge 試験と書込み観測を採用する。ノートPCは専用開発版バッジから起動し、版・合成保存領域・履歴往復を照合する。
- 作業枝への push・PR 作成、CI・Main 統合、統合後の Windows ゲストとノートPCの合成データによる Main版バッジ確認、DONE 記録 PR の統合まで続行する。開発PCの Main版バッジ確認は運航側が統合後に別途手配する。本人の通常保存領域と配備は対象外。
- 固定の適用版 `524a416efdea6f34da8a3f7facc9dee7134c03f1` を維持。再開時の最新読取版 `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md` と、Project Main `ab5d60a0f90ffcc49bf8803fb22433b88b8526bd` の入口・PROJECT・BACKLOG を照合した。最新版の回帰巡回の変更は既に固定された試験・レビューを変更しない。
- ノートPCの専用開発版バッジは製品候補 `6d77e67e931063ed572b102908d3a691ff95bc06` のHTML（SHA-256 `c96a926cb3e7d08f0fc3990dd1bb1d3469273b2e546383a1b4708b8a8de035ee`）を Edge 158.0.4370.61 で起動した。バッジの起動プロセス、読み込まれた `file://` の場所、専用の新規プロファイル、台帳未作成からの合成入力を照合。履歴往復、明示保存・訂正確定、古い編集の拒否はすべて合格。バッジと確認コマンドは終了0。
- `tools/validate-ai-governance.ps1` の事前診断で TASK-082 の前付けを既存の検査形式に合わせた。修正後は Main と候補の診断が同じ98件（両方とも終了1）。いずれも既存 TASK の前付けに関する診断で、本候補による新規診断は0件。正式CIの結果は実行後に記録する。

## 統合と統合後確認（2026-12-12）

- [製品 PR #107](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/107) の先頭 `d14e838359a017bf940114dd5fdee8fec68734a2` を固定して統合。統合 SHA は `4ab3d463991f2ea31652ab3b314be1ddb151b3d2`、tree は `997f540867b4e722ed953c88341f2b406b28da4a`。先頭と統合 SHA のツリーが一致し、試験・独立再レビュー済み製品候補との違いはこの TASK の記録だけ。
- [PR先頭の Governance CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/48862573516) と [基準 Main の対照実行](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/48862636456) は、どちらも PowerShell 7 の TASK 前付け検査で終了1。既存 TASK の同じ98件で、TASK-082 による追加診断は0件。正式 CI の判定は FAIL。統合は依頼の製品試験・独立レビュー・隔離起動の合格に基づく。PR 先頭で Project の必須検査、全881件、`test:rules`・`test:nisa`・`test:ideco`・`test:overview` を再実行し、すべて終了0。
- リモートから取得した PR 先頭の最新版バッジ、統合 SHA のノートPC（PCN-HN2402）の Main版バッジは、いずれも専用 Edge プロファイルと配布HTMLのハッシュを照合し、合成データでの履歴往復に合格（終了0）。Main版は通常バッジと保存領域に影響しない Main 配置内の TASK 専用バッジを使用した。統合 SHA の `npm run typecheck`・`npm run lint`・`npm run format:check`・`npm test`（全881件）・`npm run verify:launcher`・`git diff --check HEAD^1 HEAD` は終了0。
- Windows ゲスト（WINGUEST）の専用 Main版バッジも、GitHub Main から取得した同じ統合 SHA のHTMLと SHA-256 `c96a926cb3e7d08f0fc3990dd1bb1d3469273b2e546383a1b4708b8a8de035ee` を照合して起動した。Edge 158.0.4370.61 の隔離プロファイルで同じ月の Rev2 → Rev1 → Rev2 を往復し、下書きの金額・出所・確認状態・借入明細・訂正理由を保持した。明示保存、旧版閲覧中の訂正確定、古い編集の拒否と既存履歴の保全も合格。バッジと検査コマンドは終了0。
- 開発PCでの Main版確認は、2026-12-12 の経路決定どおり運航側の別手配に委ねる。本記録の完了範囲は Windows ゲストとノートPCの隔離 Main版確認まで。通常の配備と実データは対象外。
