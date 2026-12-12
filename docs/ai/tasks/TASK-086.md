---
schema: 1
id: TASK-086
title: "月末実績の保存エラーを別の月に表示しない"
kind: fix
status: DONE
mode: strict
risk: normal
owner:
branch: work/TASK-086
touches_paths: ["src/modules/month-end/month-end-view.ts","tests/month-end-browser.ts","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-086.md"]
verification: PASS
runtime: PASS
ci: FAIL
next_action: "開発PCの Main 版バッジ後確認（運航）"
shared:
---

# TASK-086｜月末実績の保存エラーを別の月に表示しない

- 優先 2（独立。先行TASKの完了は不要）。対象 Personal-Finance-Planner main `c259d2b027d6474641abf37c6dcb4c6aac580121`。
- 共通規定の読取版：ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の AGENTS.md・RULES.md。開始済みTASKと既存条件は変更しない。
- 合成データのみ。製品変更の着手、統合、配備はこの起票の対象外。着手GOと発注は運航側。確認は変更箇所を対象とし、15分目安・1回50分上限。Windows実機の対象確認は所定の隔離 VM と Edge の file://、端末の手配は運航で照合する。
- 既存 TASK-072・083・084 の後確認は対象外。

## 現象と根拠
`src/modules/month-end/month-end-view.ts:64–74,322–364`。月Aの保存が排他待ちの間に月Bを開くと、月Aの操作は対象月の照合で正しく拒否されるが、失敗通知は切断済みの通知ノードから文書全体の共通IDへフォールバックし、月Bの編集欄へ月Aのエラーが表示される。当該 catch の合成対照で月Bの通知ノードに書かれることを確認（ブラウザー実行ではない）。誤保存は確認していない。対象は押下時に接続済みかつ当該月が表示されていた操作の、切替後に届く失敗通知に限る。切替後に旧エディターのボタンを操作する既存の拒否・通知（tests/month-end-browser.ts:286–314、tools/test-portable-build.mjs:2516–2529）とは区別する。TASK-082 は同月の履歴閲覧中の入力保持、TASK-083 は訂正が成功したときの新有効版選択であり、今回の別月への失敗通知とは別。

## 受入と確認
- 月Aから開始した保存／確定が未完了または不成立のまま月Bを開いたとき、月Aの失敗は月Bの保存結果として表示されず、月Bの編集値・履歴・操作可否は変わらない。切替後にも月Aの未保存と理由を、月Aの操作と分かる通知で伝える。旧エディターの操作に対する既存の拒否と通知は残す。同じ月で通常の保存エラーが起きた場合は、理由を利用者が引き続き確認できる。
- 保存先の月、既存の世代・排他・有効版の拒否、下書き／確定の契約、確定後の履歴表示は変更しない。保存ロジックの作り直しは対象外。
- 合成の対象ブラウザー回帰でロック待ちの月A保存→月Bへ切替→待ち解除を制御し、保存拒否・台帳不変・月B自身の保存エラーが付かないことを確認。既存の切替後に旧ボタンを押す対照も維持する。保存開始後の実保存エラーと切替の組合せも、既存の試験用トランザクション中断等で対照し、月Aの失敗理由が分かることを確認する。月を変えずに失敗する対照でエラーが見え、入力を訂正して再操作できることも確認。
- 独立実装レビュー要。非同期の通知先と保存拒否・入力保持の境界に範囲を絞る。

## 設計レビューと着手可否（2026-12-12）

- 固定記録は設計枝のコミット `26860d93e86deb75080253b2158239579168e773` の TASK-086。起票時の Main は `c259d2b027d6474641abf37c6dcb4c6aac580121`、独立設計レビュー時の Main は `4b6c0733fe89e9ae4181309703bf688172688613`。先行 TASK の完了待ちはない。
- 上の固定仕様を独立した読み取り専用の GPT-6.2 Astra／Medium が照合。対象月切替後の通知、旧ボタンと同月失敗、保存契約、ロック待ちと実保存中断の確認条件について APPROVED、必須指摘 0 件、CLI 終了 0。仕様・合格条件は起票版を維持。
- 適用版・最新読取版は ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。2026-12-12 の運航依頼により、この記録の Main 統合後にノートPCの担当セッションが実装・試験・独立実装レビューを手配する。合成データで隔離 Windows VM とノートPCのバッジを確認し、試験と独立実装レビュー必須指摘 0 件の後に候補 push・PR 作成・Main 統合・統合後確認・DONE 記録の統合を行う。開発PCの Main 版バッジは T3 HTTP 530 のため後確認 TODO。

## 実装の着手（2026-12-12）

- Main に統合された着手記録 PR #117、実装基準 `c02aec2bd716ab7f32767a5a658681122fe7f109`。担当セッション方式で、PCN-HN2402 の専用 checkout・tmp・evidence を使用。適用版・着手時読取版は ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。
- 着手解釈。押下時に有効な編集欄から始まった操作が別月の表示中に失敗した場合は、編集欄から離れた通知に元の月と理由を表示する。保存の拒否条件や台帳に触れず、旧ボタンと同月エラーの通知、月切替先の入力・履歴・操作可否を対象試験で確認する。
- 独立実装レビュー要。試験済み候補 SHA を別の GPT-6.2 Astra／Medium が読み取り専用・ephemeral で確認し、通知先、保存拒否、編集中の値・履歴の保持と試験原票を判定する。自動試験と合成 Edge の開発版・リモート取得済み最新版・Main 版バッジは、運航依頼どおり Windows 隔離 VM とノートPCで確認する。

## 候補の試験と独立実装レビュー（2026-12-12）

- 候補 `6c956c008f3c47f72c527ba186e105e20e7b5b08`（tree `a1dde396963e77135242eb7d43d7006164bf04cf`）｜担当セッション｜変更箇所・独立レビュー・両環境の開発版と最新版バッジ合格。初回 `e376dc41bb6b2ccd63d2323444e3bb8a3f552ed5` の lint は試験の未使用ロケーター1件で終了1。ロケーターの削除後に再試験し、製品 HTML の SHA-256 `80114002efb9b824aefa60c308e90ceceb06721c354590c5e8a5e4a68ae05b27` は同一。
- `npm test -- tests/month-end.test.ts tests/month-end-http-load.test.ts tests/portable-storage.test.ts tests/file-storage.test.ts` は4ファイル32件、`npm test` は42ファイル885件合格。両方と `npm run typecheck`、`npm run lint`、`npm run format:check`、`npm run verify:launcher`、`git diff --check c02aec2bd716ab7f32767a5a658681122fe7f109 6c956c008f3c47f72c527ba186e105e20e7b5b08` は終了0。
- 試験済み候補を `codex exec -m gpt-6.2-astra -c model_reasoning_effort=medium -s read-only --ephemeral` で独立レビューし、終了0、APPROVED、必須指摘0件。元の月と失敗理由の明示、切替先の編集欄と履歴の保持、旧ボタン・同月エラー、保存契約と試験原票を照合した。
- 開発版とリモート作業枝から取得した最新版を PCN-HN2402 と Windows 隔離 VM（WINGUEST）で起動。Edge 158.0.4370.61、`file://` の HTML ハッシュ、総合サマリの月末実績画面、段階ごとの新規合成プロファイルと台帳を照合した。対象試験 `node task086-badge-proof.mjs` で、ロック待ち拒否・切替先の入力と履歴、切替後の旧ボタン、実書込み中断後の元の月への通知、同月中断からの再確定の4件が各環境・各段階で合格、終了0。初回の VM は専用アカウントのロックで停止し、再開時に排他を確保して公開鍵接続と開発版バッジの再試行1回で合格した。

## Main 統合と統合後確認（2026-12-12）

- [製品 PR #118](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/118) の head を試験済み候補に固定して統合した。製品統合 SHA は `56a482066eae72efb609ec78b6161c50b97467db`。第1親は実装基準 Main、第2親は試験済み候補で、統合 tree は候補と同一。
- リモート Main から統合 SHA を取得し、両環境の専用 Main バッジで同じ HTML・画面・新規合成保存領域を確認した。対象ブラウザー試験は各4件、統合版の対象 Vitest は32件、いずれも終了0。専用バッジの起動・試験領域を撤収し、Windows VM を正常停止して排他を解放した。
- 正式試験・独立レビュー・再開・統合時の適用版と読取版は ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。
- [Governance CI 48923449505](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/48923449505) は候補 SHA 照合を通過後、PowerShell 7 のガバナンス検査で終了1。基準 Main を同じ検査でローカル実行した際の既存診断98件と、CI の診断98件はパスを含む全文が一致し、追加0件・欠落0件。CI の後続製品試験はスキップされた。
- **後確認 TODO**。開発PC（DESKTOP-R3V088N）は T3 HTTP 530 で到達不能。Main 版バッジの起動、対象版・画面・保存先・代表操作の確認を運航側で行う。
