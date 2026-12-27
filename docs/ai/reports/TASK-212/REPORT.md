# TASK-212 実装担当の返却報告

## ② 後続フェーズ着手解釈（2026-12-28）

- `work/TASK-212` の開始時 HEAD は `f660f903d5ef54e43d23252f3f3373726162db3e`、作業領域はクリーンで GitHub の作業枝先頭と一致。Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md` を同一コミット指定で読んだ。TASK-212 の既存適用経路と今回の実装・作業枝 push 許可を維持する。open PR は該当なし。Git HTTPS は接続不可、GitHub 連携で照合。
- 今回は full write の競合後、受理を操作 ID または正規化ペイロードで確かめ、未受理の編集を端末内の独立スロットに原文保存してからサーバー確定版を表示する。未確認の保存は成功扱いせず、退避失敗時は操作を残す。貯金表の真正競合と返済計画の遅延 409 の双方、Web 全体、指定された回帰試験の合格を判定条件とする。独立レビューは進行役が判断する。

- 結論: 未完了。候補の製品・試験コード変更は行っていない。受入①②④と全ゲートの合格判定はできない。
- 対象: `work/TASK-212`、着手時 `350afddc4652d7934d070550351936b594c2ffc8`（ローカル HEAD と一致）。作業領域は着手時クリーン。
- 参照: Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` の `AGENTS.md`、`docs/ai/PROJECT.md`、`docs/ai/BACKLOG.md` を GitHub 経由で読取。共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`、`RULES.md` を同一 SHA 指定で読取。TASK-212 の既存記録に適用版の明記なし。Git の HTTPS 接続は失敗したため、リモート枝先頭の Git による直接照合は未実施。

## 実測

| 確認                                       | 終了コード | 結果                                                                                                                        |
| ------------------------------------------ | ---------: | --------------------------------------------------------------------------------------------------------------------------- |
| `node tools/test-web.mjs --upstream-chain` |          1 | `tools/test-upstream-web.mjs:303` の社会保険計算方法の旧操作で保存要求待ちが8秒後に失敗。合格件数は出力されず未確認。       |
| `node tools/test-web.mjs`                  |          1 | `tools/test-web.mjs:4654` の `.budget-expense` の旧アコーディオン `summary` 待ちが8秒後に失敗。合格件数は出力されず未確認。 |
| `node tools/test-web.mjs --task-209`       |          0 | 画面検査 64/64 件合格。                                                                                                     |

上の二つの停止は TASK-212 が裁定済みの旧ハーネス不整合と一致する。製品不具合の証拠にはしない。単体試験、関連試験、モック比較は未実施。モック比較の「未計算」件数も未計測。正本モック HTML は TASK-210 の記録では本人共有経路にあり、この作業ツリーには旧版のみがある。同一シード条件での Edge 操作は未実施。

## 再開地点と次の手

1. 正本モック HTML と比較用のシード・撮影手順を担当へ渡し、完全新規と履歴付きの条件を固定する。比較環境起因と製品起因を状態別に切り分ける。
2. Web 全体・上流連携の旧アコーディオンと保存ボタン待ちを、表形式と自動保存の操作・厳密な結果検査へ更新する。期待値の緩和やスキップはしない。
3. 全ゲートの終了コードと合格/全体件数を記録し、未計算 0 件と同一シードでの Edge 実操作を確認する。製品の初回採用・同期または risk_paths を変更する場合は、試験済み SHA の独立レビューを別の実行で行う。

CI は未実行。試験ハーネスを変更する候補では `tools/**` が CI 推奨対象となるため、最終候補での CI 実行を推奨する。Main 統合・本番配備は未実施。

## ② 継続実装（2026-12-27）

- 対象枝は `work/TASK-212`。着手前に `a2d8653bfbfe05a17db4c4711a27839a26759c55` へ合わせた。TASK-212 の実働への指示により②だけを対象とした。①と④は正本モック HTML および同一シードが未手配のため、この実行の対象外。
- `tools/test-upstream-web.mjs` で手取り詳細の変更を `/api/diff`、改訂番号、保存後状態で検査する形に変更した。家計簿の簡易モードは保存前プレビュー、簡易生活費は入力離脱時の自動保存として扱う。`tools/test-web.mjs` の費目行は表形式の行・詳細編集欄・月換算表示に合わせた。期待額や改訂番号の検査は維持した。
- 製品コードと `risk_paths` の変更なし。独立レビュー基準に該当する製品修正なし。CI は未実行、`tools/**` の変更があるため CI 推奨。

| 実測コマンド                                     | 終了コード | 合格/全体・停止点                                                                                                                   |
| ------------------------------------------------ | ---------: | ----------------------------------------------------------------------------------------------------------------------------------- |
| `node tools/test-web.mjs --upstream-chain`       |          1 | 件数出力前に貯金表の `開始残高（円）` 入力待ちで停止。手取りの `/api/diff` と家計簿の自動保存は通過。                               |
| `node tools/test-web.mjs`                        |          1 | 月周期・月次予測の検査を通過後、TASK-186 の「185対照: 直接入力・モード変更・0への編集」でクリック待ち。全体件数は出力されず未確認。 |
| `npm test -- --reporter=dot`                     |          1 | 1,791/1,792。並行実行時に TASK-207 の 5 秒タイムアウト。                                                                            |
| `npm test -- --reporter=dot --testTimeout=15000` |          0 | 1,792/1,792。単独再実行。                                                                                                           |
| `node tools/test-web.mjs --task-209`             |          0 | 64/64。                                                                                                                             |
| 関連試験 106 件相当                              |     未実施 | 対象コマンドの特定と実行が残る。                                                                                                    |

結論: ②の全件合格には未到達。次は貯金表の再描画後に開閉と入力欄を再取得する操作へ修正し、上流試験を最後まで実行する。Web 全体試験の TASK-186 停止点を単独実行で再現して原因を切り分け、必要なら対象 `tools/` の試験操作を新 DOM に合わせる。両全体試験と関連試験の全件合格を記録するまで完了判定しない。①④は正本モックとシードの手配後に別途進める。

## ② 再開実測（2026-12-27）

- 対象 `work/TASK-212`、着手時 HEAD `78de73bf1e430c6f8c821fc3d42cceb60469e9bd`、作業領域クリーン。製品コード・risk_paths は変更せず、試験ハーネス `tools/test-upstream-web.mjs` と `tools/test-payroll-bonus-web.mjs` のみ変更。製品修正を理由とする独立レビュー条件には該当しない。
- 貯金表の開始残高欄は「仮・未編集」バッジがラベルに含まれるため完全一致検索に失敗していた。ラベルを含む入力欄に絞り、初回保存に必要な警告ライン 0 円も明示入力した。再描画後の明細開閉、適用月の同名欄の区別、返済画面の表形式・自動保存に合わせて操作を更新した。TASK-186 は車通勤の詳細欄が閉じていたため、開閉状態を確認してからクリック・Space 操作するよう変更した。前年賞与累計が未確認の表示は実測の「年手取り未計算」を厳密比較し、保存不可の検査を維持した。
- `npm test -- --reporter=dot --testTimeout=15000`: 終了 0、1,792/1,792。`node tools/test-web.mjs --task-209`: 終了 0、64/64。
- `node tools/test-web.mjs --upstream-chain`: 終了 1。初期連携・貯金表・返済計画・前年賞与累計プレビューまで通過し、後段の `tools/test-upstream-web.mjs:670` の旧「月間世帯生活費」欄待ちで停止。従来の「（入力例）」期待に対し実表示は「年手取り未計算」だったため期待値を新表示に整合化した。全体件数は未出力。
- `node tools/test-web.mjs`: 終了 1。TASK-186 の「185対照: 直接入力・モード変更・0への編集」は修正後 PASS。後段 TASK-185 は 10 件不合格（旧詳細欄クリック・モード操作待ち、および同じ値の打ち直しの状態比較）。期待値の緩和・スキップなし。`tools/test-payroll-noop-web.mjs` の折り畳み操作と状態比較を切り分けて更新する必要がある。
- 関連試験 106 件の専用コマンドは `docs/ai/tasks/TASK-209.md`・`TASK-210.md`・`TASK-212.md`、`docs/ai/reports`、`package.json` の scripts、`tools/` 内の 106 の記載を探索した範囲では特定できなかった。該当コマンドの実行は未了。
- 通常権限での `git ls-remote` は github.com:443 に接続できず、`git fetch` は `.git/FETCH_HEAD` の書込み拒否で失敗。最新 GitHub 文書の再照合は未実施。昇格した Git 操作で候補 `7fcb056` を `work/TASK-212` へ push 成功。

結論: ②は未完了。次は TASK-185 の詳細欄開閉と Space 時の保存契約を単独で切り分け、上流試験の最終結果を確認し、両全体試験を全件合格させる。106 件の出所は TASK-210 の元実行記録または進行役へ照会する。①④は正本モックとシード手配後に実施する。

## ② 継続実測（2026-12-27）

- 着手時 `work/TASK-212` HEAD `1f2f761adb2d0d899871ee014f37afee12be7031`、作業領域クリーン。通常権限の `git fetch` は `.git/FETCH_HEAD` 書込拒否、`git ls-remote` は github.com:443 への接続失敗。GitHub の最新文書・枝先頭は直接再照合できなかった。TASK-212 の記録済み条件と今回の継続指示で②の試験ハーネスだけを変更した。
- 上流試験の末尾を、簡易集計の現行ラベルと入力離脱時の自動保存に変更。既存の `/api/save`、改訂番号、リンク元・予定額の厳密検査は維持した。`node tools/test-web.mjs --upstream-chain` は終了 0。スクリプトは総件数を出力しないが、最終の import・legacy parity・verified saves・approved cashflow・reload まで到達した。
- TASK-185 は廃止済み刻み幅パネル操作を除去し、車通勤詳細を再描画ごとに開くよう変更。モード往復は有効な出勤日数を設定して車通勤の保存を確認後、元へ戻す。保存済み基本給と同値の打ち直しでは金額が同じでも `origin.baseMonthlyYen: actual` へ由来が変わる実測を得たため、送信と変更後の状態を厳密比較するよう更新した。`node tools/test-web.mjs --payroll-noop` は終了 0、出力された TASK-185 の 21/21 シナリオ PASS。
- `node tools/test-web.mjs` は終了 1。TASK-186 対照と TASK-185 は全件 PASS したが、後続 TASK-194 の旧給与レイアウト・旧表示・車通勤詳細・入力由来・同時保存に関する 42 シナリオが FAIL。全体の合格/総件数はスクリプトが出力しないため未確認。特に `入力例・税引前` と現行 `仮・税引前`、旧 `.payroll-step-settings`、賞与全幅と2列の旧期待、増減ボタン44個と現行22個の差がある。42件の期待値を一括緩和せず、製品仕様と現行DOMを照合して `tools/test-payroll-compact-web.mjs` の各検査を整合化する必要がある。
- `npm test -- --reporter=dot --testTimeout=15000`: 終了 0、1,792/1,792。`node tools/test-web.mjs --task-209`: 終了 0、64/64。関連試験106件は出典未特定、進行役へ照会済み。①④は今回対象外。
- 製品コードと `risk_paths` の変更なし。製品修正に由来する独立レビュー基準に該当しない。CI 未実行。`tools/**` の変更があるため CI 実行を推奨する。

結論: ②は上流試験と TASK-185 の停止を解消したが、Web 全体試験の TASK-194 で未完了。次は TASK-194 の42件を新仕様の操作・表示・保存契約に照合し、同じコマンドを完走させる。全件合格までは②を完了扱いにしない。

## ② 給与画面試験の継続（2026-12-27）

- 着手時 `work/TASK-212` HEAD `9a647a9fb498fb1ccfa729ce2ef495d63b92b346`、作業領域クリーン、リモート枝も同一 SHA。Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md` を再照合した。TASK-212 は既存の着手済み経路を維持。
- `tools/test-payroll-compact-web.mjs` を現行 DOM と実測に合わせて更新。仮表示の 30 万円とラベル、手当追加後の 32 万円、詳細欄の再開、別タブの確定値の即時反映、携帯幅の1列、賞与ブロックの列位置、廃止された刻み幅パネル、残業の1時間刻みを、各操作・保存結果まで厳密に確認した。期待値の緩和・スキップなし。`tools/test-upstream-web.mjs` は既存差分の Prettier 整形だけを行った。製品コード・`risk_paths` の変更なし。
- **製品仕様との不一致候補（試験は変更せず保持）:** 文字 200%・電話幅 390px で詳細欄を開くと、燃料単価・往復距離・燃費の増減6ボタンについて 44px 領域の右下側 `21,21` が `elementFromPoint` で当該ボタンに当たらない。通常値・最長値の両方で再現。横長 844px・文字 200%・通常値でも「計上元の手取り計画」選択欄の縁が当たらない実測が1回出た。`payroll-target-audit.mjs` の 44px 寸法・実当たり判定は維持。製品 CSS の当たり領域か監査側のスクロール位置かを切り分ける必要がある。製品側の修正が必要なら担当範囲外のため、進行役判断とレビュー要否確認が必要。

| 実測コマンド | 終了コード | 結果 |
| --- | ---: | --- |
| `node tools/test-web.mjs --upstream-chain` | 0 | 最終 import・legacy parity・verified saves・approved cashflow・reload まで PASS。総件数の出力なし。 |
| `npm test -- --reporter=dot --testTimeout=15000` | 0 | 1,792/1,792。 |
| `node tools/test-web.mjs --task-209` | 0 | 64/64。 |
| `node tools/test-web.mjs` | 1 | 後続 TASK-194 まで到達。最終修正前の実行では TASK-194 が 6 FAIL、全体総件数の出力なし。 |
| `node tools/test-web.mjs --payroll-compact` | 1 | 最終の試験修正で TASK-194 は 49/52 PASS、上記の文字 200% 当たり判定3件のみ FAIL。 |
| `npm run lint` / `npm run format:check` / `git diff --check` | 0 / 0 / 0 | 整形後に確認。 |

結論: ②は未完了。旧試験期待による42 FAIL は現行 DOM・保存契約との照合で解消し、最終の給与単独試験は文字 200% の当たり判定3件を除き PASS。進行役は上記3件の製品挙動と監査スクロールのどちらが原因か判断し、製品変更が必要ならレビュー条件を確認して担当へ返す。修正後に `node tools/test-web.mjs` を全件再実行する。①④と関連試験106件の出典特定は今回の対象外。CI は未実行で、`tools/**` の変更があるため実行推奨。Main 統合・本番配備なし。

## ② 文字200%の当たり領域切り分け（2026-12-27）

- `work/TASK-212` 着手時 HEAD `3c67d6310b50fe2e356a67117d317347870feed8` と作業領域クリーンを確認。GitHub 連携で Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md` を照合。既存 TASK の適用経路を維持。Git HTTPS は接続拒否のため、リモート枝先頭の Git 直接照合は未実施。
- 今回変えることは監査の画面端座標だけ。44px の実当たり条件を維持し、製品コードには触れない。Playwright の同じ試験土台で `document.documentElement.style.fontSize = "200%"` と 390×844／844×390 の viewport を再現した。
- **390×844、詳細欄開、通常値と最長値:** 燃料単価・往復距離・燃費の増減6ボタンは `getBoundingClientRect()` が実寸44×44px。中央と辺の内側はボタンに当たるが、右下の中心から `(21,21)`（右下から1px）は `elementFromPoint` が親 `.payroll-steppers` を返す。座標は viewport と `main` の内部にあり、`shown()` の切り抜き矩形と生矩形は一致した。固定結果帯やスクロール位置による遮蔽ではない。視覚証拠 [phone-text200.png](phone-text200.png) の緑が当たり、赤が欠け。Playwright の実ポインタークリックでも燃料単価の値は `170→170` で変化なし。原因は `src/app/web/payroll.css` の `.sync-editor .payroll-compact .numeric-control-row button` にある `border-radius: 2px` と端数位置で、製品側の当たり領域問題として残す。
- **844×390、通常値:** 「計上元の手取り計画」select は生矩形 `top=308.34375, bottom=390.53125` で画面下端を0.53px超える。旧監査は `bottom-1=389.53125 < innerHeight=390` として検査したが、Chromium の `elementFromPoint` はその座標を画面外として `null` を返した。中央と左右・上辺は select に当たる。視覚証拠 [landscape-text200.png](landscape-text200.png) では中央が緑、画面外の下端が赤。`shown()` は途中の overflow 祖先だけを切り抜き、`main` と viewport を含めない。`scrollIntoView({behavior:"instant", block:"center"})` 後も viewport 下端の端数は残るため、監査の下辺プローブを `min(bottom-1, innerHeight-1)` に限定した。画面内の実ピクセルを検査する補正であり、対象サイズ・当たりの期待値は変更していない。補正後は同シナリオ PASS。
- 390px の6ボタンは製品修正が必要。該当 CSS は `risk_paths` の列挙外で、今回の CSS 角形状だけなら `strict_when` にも該当しない見込み。ただし製品変更は今回の担当指示外のため実施しない。進行役に、44×44px 領域の右下1pxまで当たる形状への CSS 修正を後続の担当範囲に含めるか判断を依頼する。変更する場合は対象 CSS と周辺の当たり・間隔を同じ監査で再試験する。
- ①（未計算原因・モック比較）・④（同一シードの Edge 実機）と関連試験106件の出典特定はこの継続指示の対象外。単体1,792/1,792、上流連携の終端到達、画面64/64は前回記録のままで、今回は変更していない。CI は未実行。`tools/**` の監査修正があるため CI 推奨。

| 実測コマンド | 終了コード | 合格/全体・結果 |
| --- | ---: | --- |
| `node tools/test-web.mjs --payroll-compact` | 1 | 50/52。390px・文字200%の通常/最長2件のみ FAIL。844px・文字200%の通常は PASS。 |
| `node tools/test-web.mjs` | 1 | 出力されたシナリオは86 PASS、2 FAIL（88件）。全体集計の表示はなく、FAILは給与単独と同じ390px・文字200%の通常/最長のみ。上流・TASK-185等は通過。 |
| `npm run format:check` / `git diff --check` | 0 / 0 | 監査修正と報告の差分を確認 |

結論: 844px の1件は監査座標を補正して解消。390px の通常・最長2シナリオは実際のボタン角欠けで未解消。次の手は進行役による製品 CSS 修正範囲の判断と、その後の全ゲート再実行。②を完了扱いにしない。

## ② 給与増減ボタンの角欠け修正（2026-12-27）

- `work/TASK-212` の着手時 HEAD は `076be0c03630eaefa2542c2239f1d2f8d1e3aa41`、作業領域はクリーン。前回記録の Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` と共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` を参照した。今回の `git ls-remote` は GitHub 接続不可のため、最新リモート文書の直接照合は未実施。TASK-212 の既存適用経路と、今回の CSS 修正・作業枝 push の明示許可を維持した。
- `src/app/web/payroll.css` の `.sync-editor .payroll-compact .numeric-control-row button` に `box-sizing: border-box` を明示し、`border-radius: 2px` を `0` に変更した。44×44pxの外寸と色・境界線を保ち、端数位置でも右下1pxのポインターが角丸の外へ落ちないようにした。対象は給与画面の同クラスの増減ボタン共通ルール。他画面の `.numeric-control-row` は変更なし。
- この製品修正は `docs/ai/PROJECT.md` の `risk_paths`（`src/domain/**`、`src/rules/**`、`src/data/**`、`docs/product/**`、`Personal-Finance-Planner.html`、`package.json`、`package-lock.json`、`.github/**`）外で、計算式・制度ルール、保存形式・移行、配布・公開の `strict_when` にも該当しない。初回採用・同期ロジックに関わらず、TASK-212 の独立レビュー条件に該当しないと判断した。
- 試験前に `npm run build:web`、`npm run build:sync`、`node tools/build-web.mjs --synthetic` を各終了コード0で実行し、`dist/` に CSS を反映した。反映前の `node tools/test-web.mjs` は従来と同じ390px・文字200%の2件で失敗したため判定に使用しない。`tools/payroll-target-audit.mjs` と `tools/test-payroll-compact-web.mjs` は単独実行しても本体の検査を開始しないモジュールなので、両者を呼ぶ `node tools/test-web.mjs --payroll-compact` で検証した。

| 実測コマンド | 終了コード | 合格/全体・結果 |
| --- | ---: | --- |
| `node tools/test-web.mjs --payroll-compact` | 0 | TASK-194 52/52。390px・文字200%の通常値・最長値、増減の実操作も PASS。 |
| `node tools/test-web.mjs` | 1 | 出力89件 PASS、0件 FAIL の後、TASK-171 `checkPendingBudgetRows` の `restored.transmissions.length` が期待1に対して0で停止。全体件数は出力されず未確認。給与52件は全件 PASS。 |
| `node tools/test-web.mjs --pending-edits` | 1 | 同じ TASK-171 `tools/test-web.mjs:2560` で再現。 |
| `node tools/test-web.mjs --upstream-chain` | 0 | 最終 import・legacy parity・verified saves・approved cashflow・reload まで PASS。総件数の出力なし。 |
| `npm test -- --reporter=dot --testTimeout=15000` | 0 | 1,792/1,792。 |
| `node tools/test-web.mjs --task-209` | 0 | 64/64。 |
| `npm run lint` / `npm run format:check` / `git diff --check` | 0 / 0 / 0 | 差分検査 PASS。 |

結論: 給与ボタンの角欠けは監査と操作の52件で解消。Web全体ゲートは後続 TASK-171 の保留家計行で未達のため、②全体を完了扱いにしない。次の手は進行役が TASK-171 の保存・復元シナリオを別途切り分け、全体試験を再実行すること。①（未計算原因・モック比較）・④（Edge実機）と関連試験106件の出典特定は今回の対象外。CIは未実行で、`src/**` の変更があるため推奨する。Main統合・本番配備なし。

## TASK-171 保留家計行の再送診断（2026-12-27）

- 対象は `work/TASK-212` の `80da45cd16fdcc30df07481a70ec31cdb96b7ce2`。開始時はクリーン。既存 TASK の経路と本指示の診断・報告・作業枝 push 許可を照合した。GitHub への直接接続は失敗し、Project Main・共通 Main の最新版は今回再取得できなかった。直前記録の照合版は上記のまま。本診断で製品・試験の恒久差分は作らない。
- `tools/test-web.mjs:2403-2507` は、revision 1 の状態から給与の元操作を曖昧な応答にし、その間に家計行の削除・空文字更新・同名行の再作成を保留編集として保存する。`2513-2569` は再起動後、まず revision 2 のオフラインコピーで行表示を復元し、次に `originalOperationId` を revision 2 の確定操作として渡して再照合する。期待する再送1件は元操作の再送ではなく、保留3差分を revision 2 を基点にした**新しい operationId** で送るもの。
- 経路は `controller.ts:2427-2436` → `3430-3455`（元操作の確定）→ `3669-3707`（3差分と新操作の生成）→ `3724-3762`（IndexedDB と outbox に確定）→ `3809`（送信予約）→ `3957-3977`（明示 flush）→ `4650-4719`（送信ステップ）。一時ログでは `committed=true`、元操作 `baseRevision=1`、差分が `tombstone(first) / set(second) / set(recreated)`、新 outbox の `inFlight` が存在、`queuedDiffs=0`、送信禁止条件は `false` だった。復元後の `pendingEditStatus` は `stored → none`、最終保存の `pending=[]`、`inFlight=null`、`serverRevision=2` だった。
- **判定 (a): 試験 transport の古い／不正確な前提による誤 FAIL。** `tools/test-web.mjs:2522-2524` の `checkOperation()` は照会 ID を見ず、元操作にも新操作にも `{found:true,newRevision:2}` を返す。新 outbox の生成時に `SingleFlightOutbox` コンストラクタが `checkFirst()` で操作を曖昧状態にする（`outbox.ts:74-82,174-177`）。`outbox.ts:196-211` は送信前にその ID を照会し、この偽陽性を確定とみなして送信しない。revision 2 は新操作の基点と同じであり、新操作の成功を示す応答ではない。`controller.ts:4815-4866` はその確定応答を反映するため、outbox が空になる。原因は revision 比較や保留差分生成の失敗ではなく、ID を区別しない試験スタブ。
- 再現: `node tools/test-web.mjs --pending-edits` で既報と同じ `restored.transmissions.length` 0対1の FAIL。短縮診断用に一時的に対象ケースを直接呼び、ログを追加して同じ失敗を再現した。次に試験スタブだけを一時変更し、`originalOperationId` の照会は `{found:true,newRevision:2}`、新 ID の照会は `{found:false}` としたところ、対象の `TASK-171: atomic row edits preserve stable IDs, empty values and tombstones` が連続2回 PASS した。診断用変更はすべて戻し、製品コードと試験コードの作業差分がないことを確認した。
- 次の手: 進行役の指示で TASK-171 試験スタブを ID 別の応答に修正し、対象試験と Web 全体試験を再実行する。製品側の修正はこの診断からは不要。通常保存・競合解消・TASK-197/202 の outbox 契約へのリグレッションを示す証拠はない。Web 全体の PASS は未達のまま。

## TASK-171 試験スタブ修正と全体試験の再開（2026-12-27）

- 着手時 `work/TASK-212` HEAD は `e23e059c4152c351e242f478156fd14ec294765b`、作業領域はクリーン。既存TASKの経路と、今回の試験スタブ修正・報告・作業枝 push の指示を照合した。`git ls-remote origin refs/heads/main refs/heads/work/TASK-212` は github.com:443 への接続失敗で、最新リモート文書・枝先頭の直接照合は今回もできなかった。直前の照合版は Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066`。
- `tools/test-web.mjs` の TASK-171 `checkPendingBudgetRows` 内の `checkOperation(operationId)` だけを修正。`originalOperationId` なら `{found:true,newRevision:2}`、新しい ID なら `{found:false}` を返す。再送1件・新 ID・3差分の厳密な期待値は変更していない。製品コードの変更なし。

| 実測コマンド | 終了コード | 合格/全体・結果 |
| --- | ---: | --- |
| `node tools/test-web.mjs --pending-edits` | 0 | TASK-171 の保留家計行まで PASS。スクリプトに総件数の出力なし。 |
| `node tools/test-web.mjs` | 1 | 表示された89件 PASS 後、TASK-171 の保留家計行も通過。次の `checkUpstreamConfirmation` (`tools/test-web.mjs:1860`) で `getByLabel('本人の既定負担割合').first()` が入力欄ではなく `div[role=group].budget-presets` に解決され、`.fill('44')` が失敗。全体総件数は未出力。 |
| `node tools/test-web.mjs --upstream-chain` | 0 | 最終 import・legacy parity・verified saves・approved cashflow・reload まで PASS。スクリプトに総件数の出力なし。 |
| `node tools/test-web.mjs --payroll-compact` | 0 | 52/52。 |
| `npm test -- --reporter=dot --testTimeout=15000` | 0 | 1,792/1,792。 |
| `node tools/test-web.mjs --task-209` | 0 | 64/64。 |
| `npm run lint` / `npm run format:check` / `git diff --check` | 0 / 0 / 0 | 差分検査 PASS。 |

結論: TASK-171 の誤FAILは解消した。②の Web 全体試験は次の別の旧セレクタで停止したため未完了。今回の指定はスタブだけの修正なので、他の試験コードは変更していない。次の手は進行役が `checkUpstreamConfirmation` と同じ `getByLabel('本人の既定負担割合').first()` を使う後続箇所の入力欄指定を実DOMと照合し、試験期待を保ったまま更新して Web 全体試験を終端まで再実行すること。①・④と関連試験106件の出典特定は対象外。CI未実行。`tools/**` の変更があるためCI実行を推奨する。Main統合・本番配備なし。

## ② 家計入力セレクタ修正と次の停止点（2026-12-27）

- `work/TASK-212` の開始時 HEAD `60cc57c491a554e0642d85b409fb4f2f2bf9f49d` とクリーンな作業領域を確認。既存 TASK の適用経路と今回の試験修正・報告・作業枝 push 指示を照合した。`git fetch origin` は `.git/FETCH_HEAD` の書込拒否、GitHub API は接続拒否で、最新リモート文書・PR の再照合は未達。直前に記録された Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` を参照した。
- `src/modules/budget/budget-view.ts` で入力欄は `name="global-share"`、同名の `role="group"` は `.budget-presets` と確認した。`tools/test-web.mjs` 内の同じ曖昧な `getByLabel` を `input[name="global-share"]` に限定した。入力値や保存後の期待値は変更していない。
- Web 全体試験は旧「世帯設定を保存」ボタンが存在せず次に停止した。現行レイアウトの編集確定操作に合わせ、該当上流試験の保存操作を入力欄での Tab に変えた。その後、TASK-171 まで再通過したが、`checkUpstreamConfirmation` は旧 `/api/save` の送信を待ち続けたため中断（終了コード1、出力88件 PASS、全体件数未出力）。現行家計編集は `/api/diff` を使う。旧 `/api/save` を前提とする要求・応答・競合検査の整合化が残る。製品コードは変更していない。

| 実測コマンド | 終了コード | 合格/全体・結果 |
| --- | ---: | --- |
| `node tools/test-web.mjs` | 1（中断） | 88件 PASS 後、旧 `/api/save` 送信待ち。全体件数未出力。②は未完了。 |
| `node tools/test-web.mjs --upstream-chain` | 0 | 終端まで PASS。総件数の出力なし。 |
| `node tools/test-web.mjs --payroll-compact` | 0 | 52/52。 |
| `node tools/test-web.mjs --pending-edits` | 0 | TASK-171 保留家計行まで PASS。総件数の出力なし。 |
| `npm test -- --reporter=dot --testTimeout=15000` | 0 | 1,792/1,792。 |
| `node tools/test-web.mjs --task-209` | 0 | 64/64。 |
| `npm run lint` | 0 | PASS。 |

次の手は `checkUpstreamConfirmation` と `checkSupersededUpstreamConflict` の旧 `/api/save` 前提を、現行 `/api/diff` の operation ID・revision・送信形式に合わせて更新すること。その後 Web 全体試験を終端まで再実行し、後続の旧保存ボタン参照も実際の到達結果に沿って修正する。期待値の緩和・スキップはしない。①・④と関連試験106件の出典特定は対象外。CI 未実行で `tools/**` 変更のため推奨。Main 統合・本番配備なし。
## ② `/api/diff` 上流確認の再調査（2026-12-27）

- 開始時 `work/TASK-212` HEAD は `31fb3deeda71eefd2fc88d5ed08b22ad26ca5d2c`、作業領域はクリーン。GitHub connector で Project Main の `AGENTS.md`・`PROJECT.md`・`BACKLOG.md`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md` を読んだ。Git のリモート接続は失敗し、作業枝 PR は connector 検索で該当なし。既存TASKの経路と、試験修正・報告・作業枝 push の指示を照合した。
- `checkUpstreamConfirmation` と `checkSupersededUpstreamConflict` の保存経路を一時的に `/api/diff` に変更して検証した。最初の送信本文には `operationId`・`baseRevision`・`diffs` があり、家計差分と revision 1 の If-Match を確認できた。保留中の古い `/api/state` 取得後、現行画面は「同期中」で入力値44を保持し、旧試験の「保存結果を確認できません」表示にはならない。旧「再読込」で `/api/state` を待つ箇所も現行 API ではタイムアウトした。
- 保存確定後の次の操作まで試験経路を進め、人工 409 の箇所を調査した。旧試験はサーバー revision を進めずに 409 を返す。現行 `/api/diff` は `baseRevision` とサーバー revision の不一致を競合として扱うため、この人工応答の後も UI は「同期中」のまま、サーバー revision 3 のままだった。正しい検査には別タブの実保存で revision を進め、競合時の副本・回復・再送を観測する組み直しが必要。期待値の緩和・スキップや製品コードの変更は行っていない。試験コードの一時変更はすべて戻した。
- `node tools/test-web.mjs` は終了コード1。給与52件と TASK-171 保留家計行まで通過後、`checkUpstreamConfirmation` の旧表示待ちで停止し、全体件数は未出力。短縮診断用の一時経路は `/api/diff` の初回送信・保存を通過したが、人工409後の旧競合表示待ちで停止（終了コード1）。全ゲート合格には未達。後続の上流連携・給与単独・保留編集・単体・画面検査は今回は再実行していない。前回の合格記録を今回の実測として扱わない。
- 次の手は、`checkUpstreamConfirmation` の古い `/api/state`・表示・人工409前提を現行 outbox の `/api/ops/<operationId>` と実際の revision 競合に合わせて再設計し、`checkSupersededUpstreamConflict` も同じ契約で更新すること。その後 Web 全体試験を終端まで実行し、指定された個別ゲートを再確認する。②は未完了。①・④と関連試験106件の出典特定は対象外。CI未実行。Main統合・本番配備なし。

## ② 上流確認の現行API化と次の停止点（2026-12-27）

- 開始時の `work/TASK-212` HEAD は `72615e0423333e990d0c8803dedb8289a3824ff2`、作業領域はクリーン。既存TASKの経路と、試験修正・報告・作業枝pushの指示を照合した。`git ls-remote` は github.com:443 への接続失敗で、最新リモート文書と枝先頭の再取得はできなかった。前回記録の Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` を参照した。
- `tools/test-web.mjs` の `checkUpstreamConfirmation` と `checkSupersededUpstreamConflict` を現行 `/api/diff` の `operationId`・`baseRevision`・`If-Match` と、実際に別タブが保存して revision を進めた 409 に変更した。応答消失時の `/api/ops` 照合、端末内に保持した競合、再読込後の競合UI、端末側／別端末側の採用、その後の再送と保存値を検査する。旧 `/api/state` の人工応答、revision を進めない人工409、旧保存ボタンへの依存をこの2関数から除いた。製品コードの変更なし。短縮診断では3ケースが連続2回通過し、診断用分岐は削除した。

| 実測コマンド | 終了コード | 結果 |
| --- | ---: | --- |
| `node tools/test-web.mjs` | 1 | TASK-171 と更新した上流3ケースを通過。次の `checkPayrollDiffRecovery` で、現行同期版ホームにない旧「表示名を保存」ボタン待ちで停止。全体件数は未出力。 |
| `node tools/test-web.mjs --upstream-chain` | 0 | import・legacy parity・verified saves・approved cashflow・reload までPASS。総件数の出力なし。 |
| `node tools/test-web.mjs --payroll-compact` | 0 | TASK-194 52/52。 |
| `node tools/test-web.mjs --pending-edits` | 0 | TASK-171 保留家計行までPASS。総件数の出力なし。 |
| `npm test -- --reporter=dot --testTimeout=15000` | 0 | 1,792/1,792。 |
| `node tools/test-web.mjs --task-209` | 0 | 64/64。 |
| `git diff --check` | 0 | 差分検査PASS。 |

結論: 指定の上流確認2関数は現行APIの実競合で通過したが、Web全体は後続の旧ホーム操作で停止し、②は未完了。`checkPayrollDiffRecovery` 内と後続の同じ「表示名を保存」参照を、現行同期版に存在する編集操作・保存APIに合わせ、元の競合・保持・再送の期待を保ったまま修正してWeb全体を再実行する。①・④と関連試験106件の出典特定は対象外。CI未実行。Main統合・本番配備なし。

## ② 給与差分回復の部分追随と次の停止点（2026-12-27）

- 開始時の `work/TASK-212` HEAD は `77b5aafad388a04e6e5aaa3b07dece98b7f72b12`、作業領域はクリーン。TASK と既存の報告から今回の試験修正・報告・作業枝 push の許可を照合した。`git fetch origin main work/TASK-212` は `.git/FETCH_HEAD` の書込拒否、`git ls-remote` は github.com:443 への接続失敗で、最新のリモート文書・PR・枝先頭は照合できなかった。直前の照合版は Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066`。製品コードは変更していない。
- 現行同期版のホームは読み取り専用。`checkPayrollDiffRecovery` の最初の表示名保持ケースを家計の負担割合入力に移し、別タブの給与確定後も編集中の46%を保持し、離脱時に `/api/diff` で保存して給与値と両立する確認へ更新した。次の家計ケースも離脱保存へ変更した。通勤チェックは現行DOMで詳細を展開してから操作するようにした。保持・保存後の revision と値の期待は維持した。
- 一時的な短縮診断分岐で当該関数を実行し、上記のケースを通過した後、旧 `NISA案を作る` ボタン待ち（`tools/test-web.mjs:3543`）で停止した。短縮分岐は削除済み。終了コード1、全体件数未出力。通常の `node tools/test-web.mjs` は TASK-194 の途中まで実行して中断したため全体判定に使えない。`node --check tools/test-web.mjs` と `git diff --check` は終了コード0。
- ②は未完了。次の手は同関数の NISA・返済案・競合解決後の旧ホーム保存操作を現行画面に合わせて更新し、その後に残る旧ボタン参照も修正すること。全体試験完走後に指定された個別ゲートを再実行する。今回は個別ゲートの再実行なし。①・④と関連試験106件の出典特定は対象外。CI未実行。Main統合・本番配備なし。
## ② NISA・返済・認証失効シナリオの継続診断（2026-12-27）

- 開始時の `work/TASK-212` HEAD は `579a06a03c6541ef9f46aaae1c7e014bf8546d34`、作業領域はクリーン。既存 TASK と今回の実装・報告・作業枝 push 指示を照合した。GitHub 最新文書の取得は今回未実施。
- `checkPayrollDiffRecovery` の旧 NISA／返済／ホーム操作を現行 DOM で置き換える一時診断を行った。NISA は「毎月積立額（円）」の離脱保存、返済は借入先行の離脱保存、ホームの保持確認は家計負担割合の `/api/diff` 保存で進めた。NISA は試験シードに本人の生年月日がなく入力検証で止まるため、一時的に生年月日を補った。これらを通過し、競合解決後の給与値保持も通過した。
- その先の認証失効ケースは、旧 `/api/save` 保留を `/api/diff` 保留へ変更すると、Tab 1 の「認証を確認できない」表示待ちで停止した。保留送信下での現行送信順序が未確定で、単純な API 名の置換では元の検査意図を保証できない。この状態で NISA・返済の競合期待を弱める変更を採用せず、一時診断の試験コードは元に戻した。製品コードの変更なし。
- 実測: `node tools/test-web.mjs` は終了コード1。給与・TASK-171・上流確認を通過後、旧 NISA ボタン待ちで停止し、全体件数未出力。短縮診断 `TASK212_RECOVERY_ONLY=1` は終了コード1、認証失効ケースの旧表示待ちで停止。`node --check tools/test-web.mjs` は終了コード0。Web全体試験未完走のため、指定された後続ゲートは今回再実行していない。②は未完了。
- 次の手: NISA・返済の別タブ競合で `/api/diff` の revision と両計画の保持を検査する現行シナリオを組み、認証失効ケースは保留中の送信順序と 403 の対象操作を観測してから更新する。その後 Web 全体を完走させ、指定ゲートを再実行する。①・④および関連試験106件の出典特定は今回の対象外。CI未実行。Main統合・本番配備なし。

## ② NISA・返済の現行入力を使った停止点の調査（2026-12-27）

- 開始時 `work/TASK-212` は `1f2f179efedb5cf059bb632a8b524cfeda634977`、作業領域はクリーン。GitHub connector で Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md`、作業枝先頭一致、該当 PR なしを確認した。既存 TASK の適用経路を維持する。
- `node tools/test-web.mjs` は終了コード1。給与・TASK-171・上流確認を通過し、従来どおり旧「NISA案を作る」待ちで停止した。総件数は出力されず未確認。
- 一時的な短縮診断で、試験シードの本人に妥当な生年月日を付け、現行 NISA の月額入力をフォーカスしたまま別タブで返済計画の開始元本を編集した。返済欄は500円を表示したが、`/api/diff` の POST は30秒間観測できず、サーバー revision は18のままだった（終了コード1）。複数欄を連続編集した診断では、先行編集で revision が19へ進んだ後、次の編集は表示が旧値に戻り、待った POST は来なかった。再描画と自動保存の発火順序を試験手順だけで確定できず、製品側の入力確定処理の疑いも残るため、ここで停止した。
- 一時診断の試験コードはすべて元に戻し、製品コードの変更もない。②は未完了。`--upstream-chain`・`--payroll-compact`・`--pending-edits`・単体試験・`--task-209` は全体試験未完走のため今回再実行していない。①・④と関連試験106件の出典特定は対象外。
- 次の手: 返済欄の `change`・`focusout`、再描画、`/api/diff` の送信順序をブラウザで観測し、試験操作だけの問題か製品側の確定処理かを切り分ける。製品側なら範囲と修正許可を進行役で確認する。認証失効ケースは未到達のため、403 の送信順序と回復を観測してから更新する。CI未実行。Main統合・本番配備なし。

## ② 返済計画の入力確定・再描画診断（2026-12-27）

- 対象 `work/TASK-212` の開始時 HEAD は `f1ce06c77efbcfaadc103ec8326ab6a7789fd46a`、作業領域はクリーン。既存TASK経路と今回の診断・報告・作業枝push指示を照合した。GitHub最新版文書の再取得は今回未実施。製品・試験の恒久変更なし。試験基盤 `tools/test-web.mjs` の Playwright `msedge` headless、合成 sync サーバー、`syntheticHistory()` と同一環境で一時診断コードを実行し、終了コード0を確認後に削除した。
- 単独手順: `/#/repayment-plans` の「開始元本（円）」を `0→300` に `fill`、Tab。`input→change→focusout` を観測。操作開始約0.27秒で **POST `/api/save`** と200応答があり、revision `1→2`、入力値300を保持した。3.5秒の観測中 **`/api/diff` は0件**。`300→400→500` もそれぞれ `/api/save` 200、revision `2→3→4` と保存された。30秒の `/api/diff` 待機では成功を検出できない。
- 別タブ手順: 返済欄300を保存後、元タブの欄をフォーカスしたまま375と入力。別タブ `/#/budget` で `input[name="global-share"]` を44に変更しTab。別タブが `/api/diff` を送って revision `2→3`。約1.8秒後も元タブの375は表示・フォーカスとも保持され、その時点で375の保存要求はない。元タブを400に変更しTabすると `/api/save` 200で revision `3→4`。したがって、この実測では別タブの確定だけによる返済編集中入力の消失は再現しなかった。
- 連続操作: 元本500を保存後、元本に600を入力して「毎月の返済設定額（円）」をクリック。元本の `focusout` で保存処理が始まり、元本の旧DOMノードは `isConnected=false`、アクティブ要素は `body`、詳細欄は「保存を確認しています。」に置換された。約1秒後、`/api/save` 200で revision `5→6`、元本600は保存されたが、次欄の値は旧値0のまま、クリックによるフォーカスは成立しなかった。次欄への入力を続ける操作は失われうる。これは保留debounceの消失ではなく、元本保存の開始時に次欄を含むフォームを破棄する順序による。
- コード根拠: `src/app/web/plan-display.ts:161-179` は数値欄の `change` を保留し `focusout` で公開。`src/app/web/repayment-plans-view.ts:272-293,333-362` は計画全体を検証し、既存計画または数値欄なら `commit`。`src/app/web/sync.ts:1344-1381` は返済計画の commit を `save("save",...)` へ渡す。`src/app/web/sync.ts:565-605` は `submitWrite` 開始時に `clear()` し、返済 route を draft 保持対象に含めず、確定後 `load()` する。`src/app/web/sync.ts:394-399` の `clear()` が `details.replaceChildren()` して入力DOMを破棄する。`src/app/web/local-first/controller.ts:330` は full write を `/api/save`、差分を `/api/diff` に送る。別タブ確定の背景照合 `src/app/web/sync.ts:783-825` は返済画面を再描画せず、給与画面だけを条件付きで `load()` する。NISAも `src/app/web/sync.ts:1384-1450` で full write 経路を使い、`src/app/web/nisa-plans-view.ts:241` が同じ `onPlanChange` を使うため、確定時の次欄フォーカス喪失が同種に起きうる。給与は差分経路と別の再描画条件であり、今回の再現から同一挙動とは断定しない。
- **判定:** `/api/diff` が30秒来ない点は **(a) 試験のAPI前提誤り**。返済計画は `/api/save` の full write であり、正しいTab離脱では即時に保存された。一方、欄間クリック時のフォーカス喪失は **(b) 製品側の実挙動**。別タブ revision 更新のみで未保存値が消える仮説は今回否定された。前回の「表示が旧値へ戻る」個別事象までは再現せず、原因を同一と断定しない。
- 次の手: 進行役が返済・NISAの確定時に次欄の操作を保てる製品修正の要否と範囲を決める。その後、試験の返済保存待機を `/api/save` に直し、フォーム再生成後の入力を新ノードで行う現行手順として競合シナリオを検証する。①、④、関連試験106件の出典特定は対象外。CI・全体ゲート未実施。Main統合・配備なし。
## ② 現行 full write・認証失効ケースの更新（2026-12-27）

- 開始時 `work/TASK-212` HEAD は `2c8b5d22261e6d1ceb52a031edfb241f06f84ab9`、作業領域はクリーン。既存 TASK の経路と今回の試験修正・報告・作業枝 push 指示を照合した。
- `checkPayrollDiffRecovery` の旧 NISA・返済・ホームのボタン操作を現行入力の離脱保存に更新。NISA と返済の別タブ編集では、編集中の値と相手側の給与更新の両方を確かめた。返済の POST `/api/save` は 200、revision 進行、再描画後の値を確認した。競合解決前後の full write 検査も返済入力で実行した。
- 認証失効ケースでは、Tab 2 の保留送信を現行家計の `/api/diff` に変更。送信の `operationId` と `baseRevision`、共有 operation gate による送信順序、Tab 1 の 403 後の revision 不変・失効表示・両タブ消去を確認した。
- 対象同期ケースの短縮実行は終了コード 0（同期ケース 1/1）。`node tools/test-web.mjs --upstream-chain` は終了コード 0（上流連携の出力項目 6 件合格）。`node tools/test-web.mjs --payroll-compact` と `--pending-edits` はともに終了コード 0（総件数はハーネスから未出力）。`npm test -- --reporter=dot --testTimeout=15000` は終了コード 0、1,792/1,792 件。`node tools/test-web.mjs --task-209` は終了コード 0、64/64 画面検査。Web 全体は画面試験の途中で対象ケース反復へ切り替えるため中断し、全体件数は未出力。対象ケースの実行後に続く `checkTakeHomeLayout` は旧「車通勤の説明」ボタン待ちで停止した。画面検査を一時的に現行の details へ変えた追加診断では、旧「年間手取り（概算）」期待も現行 DOM と異なり、現行の「年間手取り」は折りたたみ内で非表示だった。未確定の画面検査変更は戻した。したがって②の全件合格は未達。
- (b) 返済の欄間クリック時、`sync.ts` の `clear()` → `load()` により短時間フォームが再生成され、次欄のフォーカスが失われる。元本値は保存される。今回製品コードは修正していない。
- 次の手: `checkTakeHomeLayout` の現行 DOM と折りたたみ表示の契約を確認し、期待を弱めず試験を更新してから Web 全体を完走する。①、④、関連試験106件の出典特定は対象外。CI・Main統合・配備なし。
## ② 手取り画面・貯金表ハーネスの継続（2026-12-27）

- 開始時 `work/TASK-212` は `cd041e45e837caa248d82112860be9ca9ba31207`、作業領域はクリーン。既存TASKの試験修正・報告・作業枝push指示を照合。`git fetch` は `.git/FETCH_HEAD` 書込拒否、`git ls-remote` は GitHub への接続失敗で、最新リモート文書と枝先頭は再取得できなかった。製品コード変更なし。(b) 返済の欄間フォーカス喪失は記録のみで、製品修正なし。
- 手取り画面の試験は車通勤ヘルプの親 `details.payroll-details`、手取り内訳の子 `details.take-home-result-details` を開くよう更新。現行ラベルの「年間手取り」「月平均手取り」を検査し、年間手取りの内訳額と概要額を照合する。低い画面では月平均額が表示され、年額の概要は非表示になる現行配置へ合わせた。給与連携の上部バナーもリンク先と「保存済み連携」を検査した。製品の金額期待は緩めていない。
- 貯金表の旧「最新の確定月末を自動参照」文言は `収支の明細・取り込み・連携` の折りたたみ内にあるため、検査前に展開した。次の旧「計算条件」ボタン待ちで停止。現行は `details` 内の自動保存フォームであり、後続の確認ダイアログ前提を含む `checkSavings` は追加整合化が必要。

| 実測コマンド | 終了コード | 結果 |
| --- | ---: | --- |
| `node tools/test-web.mjs` | 1 | 給与・TASK-171・上流確認・給与差分回復まで通過。`checkSavings` の旧「計算条件」ボタン待ちで停止。全体件数未出力。 |
| `node tools/test-web.mjs --take-home-layout` | 1 | 手取りの冒頭配置を通過し、プレビューの旧「家計に未反映」件数期待で停止。総件数未出力。 |
| `node tools/test-web.mjs --upstream-chain` | 0 | 出力6項目PASS。総件数未出力。 |
| `node tools/test-web.mjs --payroll-compact` | 0 | TASK-194全ケースPASS。総件数未出力。 |
| `node tools/test-web.mjs --pending-edits` | 0 | TASK-171保留編集までPASS。総件数未出力。 |
| `npm test -- --reporter=dot --testTimeout=15000` | 0 | 1,792/1,792。 |
| `node tools/test-web.mjs --task-209` | 0 | 64/64。 |
| `node --check`（変更した2試験ファイル）、`git diff --check` | 0 | PASS。 |

②は未完了。次の手は `checkSavings` の計算条件と後続編集操作を現行の折りたたみ・自動保存契約に合わせ、手取りプレビューの現行状態を確認して旧期待を更新すること。その後 Web 全体を完走させ、指定ゲートを再実行する。①・④と関連試験106件の出典特定は対象外。CI未実行。Main統合・配備なし。

## ② 計算条件の自動保存・手取りプレビュー件数の再照合（2026-12-27）

- 開始時 `work/TASK-212` HEAD `0f4b4173f5aee32f5b851cd0088d9ae08dc0422b`、作業領域はクリーン。TASK の実装・報告・作業枝 push 指示を照合した。`git ls-remote` は GitHub 接続拒否で最新版・PR は再照合できなかった。製品コードは変更していない。
- 貯金表の計算条件は現行 DOM の `details` で展開し、変更イベントで自動保存する。ハーネス冒頭をその操作へ変更し、最終保存値の開始残高（手動、2023-12-01、100円）・警告ライン80円の検査を追加した。ほかの編集画面は確認ダイアログを使うため従来検査を保持した。全体試験は給与、保留編集、上流競合、差分回復まで通過した後、貯金表の不正入力 `1.5` で旧エラー文言が表示されず停止した（終了コード1、総件数未出力）。自動保存中の再描画・検証発火順序を未特定で、②は未完了。
- 手取りプレビューの居住地なしシードは、現行 DOM で「家計に未反映」0件、「あなたの手取りは未計算です：勤務先の都道府県が未選択です」を観測した。件数検査を0とし、理由の検査を追加した。`--take-home-layout` はその箇所を通過したが、後続の生年月日なしシードで旧「入力例」期待に対して「年手取り 未計算」が出た。さらに入力誘導も0件で停止（終了コード1、総件数未出力）。この入力誘導の不在は製品側判定の疑いがあるため、期待を緩めず製品コードも変更せず停止した。
- `node tools/test-web.mjs --upstream-chain` は終了コード0、出力6項目すべてPASS。`npm test -- --reporter=dot --testTimeout=15000` は終了コード0、1,792/1,792。`node tools/test-web.mjs --task-209` は終了コード0、64/64。`node tools/test-web.mjs --payroll-compact` は終了コード0、TASK-194 の全出力ケースPASS（総件数未出力）。`node tools/test-web.mjs --pending-edits` は終了コード0、TASK-171 保留家計行までPASS（総件数未出力）。関連試験106件の出典特定と①・④は対象外。CI未実行、Main統合・配備なし。
- 次の手: 貯金表の `change` 発火と再描画時点のエラー DOM・revision を観測し、旧エラー検査を現行自動保存に整合化する。手取りの生年月日欠落シードで `take-home-guide` が生成されない理由を製品側とハーネス側に切り分け、製品側なら進行役へ修正範囲を返す。全体・手取り検査を完走後、指定の全ゲートを再実行する。
## ② 貯金表の不正入力・生年月日欠落時の誘導診断（2026-12-27）

- 対象の開始時 HEAD は `b447365c1db08d604d4cc190137b057eb5bd3b85`。作業枝 `work/TASK-212`。`git fetch` は `.git/FETCH_HEAD` 書込拒否、`git ls-remote` は github.com:443 接続失敗で、GitHub 最新文書・リモート枝・PR の今回の再照合はできなかった。TASK に記録された既存経路で診断した。製品コード・試験コードの恒久変更なし。診断用の一時変更は元に戻し、`git diff --quiet` は終了コード0。
- **貯金表：判定 (a)、ただし旧期待の前提が不足。** 合成 sync サーバーと headless Edge で `savingsHistory()` を読み、`/#/device` で端末を有効化、貯金表の「計算条件」を開き、開始残高の参照を「手動」、基準日を `2023-12-01`、開始残高を `1.5` として Tab 離脱した。旧「金額・日付は整数で入力してください。」は出ず、同じ設定パネルの `p.alert[role=alert]` に **「警告ラインを入力してください。」** が表示された。エラー表示そのものは存在する。`src/app/web/savings-view.ts:608-696` の `change()` は初期プレビューで警告ラインが未編集なら、`number(balance.value)` に到達する前にその文言を投げる。`src/app/web/savings-view.ts:138-142` は `1.5` を整数形式違反として扱い、`src/app/web/savings-view.ts:704-719` は入力中のエラー表示・消去を扱う。したがって旧文言の不在は検証の無効化ではなく、未編集警告ラインの先行検証が原因。警告ライン `80` を先に入力する追加試行では自動保存で revision が1から2に進み、フォームが再描画された後、旧手順の開始残高 `1.5` は画面値 `100000` に戻り、エラー欄は空だった。試験は保存完了後の新しいフォームで条件を設定し直す必要がある。警告ラインを満たした新フォームで整数エラーまで到達する確認は未実施。
- **手取り：判定 (a)、誘導は存在。** `node tools/test-web.mjs --take-home-layout` と同じ `build()` シードで本人の `birthDate` を削除し、`/#/take-home` を headless Edge で開いた。概要は「年手取り 未計算」「月平均手取り 未計算」。同時に `p[data-testid=take-home-guide]` が **1件**あり、中身は `button[data-guide-key=birth]`「生年月日へ移動」。主要項目にも「生年月日を登録」と日付入力があり、誘導欠落は再現しない。旧「年手取り（入力例）」期待で試験は先に停止するため、後続の誘導件数を試験の失敗結果から0件と判断できない。`src/modules/take-home/take-home-sync-layout.ts:124-131,281-297,532-540,757-783` は表示値・不足項目の所在・誘導を別々に構築し、`src/modules/take-home/take-home-guidance.ts:294-295` は生年月日不足を `birth` ターゲットにする。`src/domain/take-home-display-estimate.ts:269-320` は例示可否を判定し、`src/modules/initial-projection.ts:7-29` は初回プレビューの条件を絞る。数値が「未計算」でも入力誘導は独立して表示される。
- 実測終了コード：貯金表短縮診断 1（旧整数文言待ちで停止）、追加試行 1（同じ旧文言待ちで停止）、`--take-home-layout` 1（旧「入力例」期待で停止）。全体件数は出力されず、全ゲートの合格判定はしていない。次の手：貯金表試験を警告ラインの初回編集・自動保存・フォーム再取得を含む手順へ整合化し、`1.5` の整数エラーをそこで確認する。手取り試験は「未計算」と実在する `birth` 誘導をそれぞれ検査し、他のシード期待も個別に照合する。①・④・関連試験106件の出典特定は対象外。CI、Main統合、配備なし。

## ② 継続実装・停止点（2026-12-27）

- `git fetch origin work/TASK-212` と `git log origin/work/TASK-212 --oneline -3` でリモート先頭 `3888874b3ce7a4f3493a1d7af5ed81f549c4d08f` を確認。ローカル `b447365` の未コミット差分は破棄の自動承認が拒否されたため stash に保存し、fast-forward 後に試験コード2ファイルだけ戻した。報告書の重複追記は戻さず stash に保持。Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` を fetch し、`AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md` に作業枝との差分がないことを確認。TASK-212 の既存経路と今回の実装・push 指示で継続。
- 貯金表は警告ライン80円を先に入力し、改訂番号と保存値を確認した後にフォームを再取得する手順へ変更。現行ラベルの初期値バッジには部分一致を使い、保存後に閉じる設定欄を再展開するよう変更した。`node tools/test-web.mjs` は3回とも終了コード1。最後の実行は警告ライン保存後を通過し、開始残高 `1.5` の入力時にフォームが再度閉じたため停止（`tools/test-savings-web.mjs:145`、総件数未出力）。最後の実行後、手動モード選択と基準日入力の各後にも再展開を加えたが、未実行。整数形式エラーへの到達は未確認。
- 手取りは生年月日欠落時の「年手取り 未計算」と `button[data-guide-key=birth]` を確認するよう修正。未確認賞与の `bonus-treatment` は `src/modules/take-home/take-home-sync-layout.ts` の `locate()` が明示的に移動先から除外するため、存在しない誘導ボタンを待たず、未確認理由・誘導不在・保存要求を検査した。後続の単一賞与と画面配置を現行 `bonus-rows`・未計算表示へ整合化し、TASK-191 ケースは PASS。`node tools/test-web.mjs --take-home-layout` は複数回とも終了コード1、総件数未出力。最後は TASK-188 R1 の前年賞与累計確認後に旧「手入力は未反映・自動概算」待ちで停止（`tools/test-take-home-layout-web.mjs:1349`）。実測は「年手取り 未計算」、例示0件、誘導0件、理由「賞与の社会保険区分が未確認です」。製品側判定またはシード前提の疑いが残るため、製品コードは変更していない。
- `npx prettier --write` と `git diff --check` は終了コード0。②は未完了。全体・手取りの全件合格後に指定された上流連携・給与・保留編集・単体・画面検査を再実行する条件なので、今回の最終候補ではこれらの再実行と件数記録は未了。①・④・関連試験106件の出典特定は対象外。CI、Main統合、配備なし。次の手は、貯金表で再展開後に `1.5` の整数エラーを確認し、手取りの前年賞与累計シードで区分選択が未計算理由に反映されない原因を状態・保存・製品判定に切り分けること。

## ② 貯金表の整数エラー到達・賞与区分の製品側疑い（2026-12-27）

- 開始時 `work/TASK-212` HEAD は `ac083b638f79f60b89c7f6978a007a26d6878061`、作業領域はクリーン。TASK の試験修正・報告・作業枝 push 指示を照合した。`git fetch origin` は `.git/FETCH_HEAD` 書込拒否で、最新リモート文書・枝先頭は今回再取得できなかった。前回照合した Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` と共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の記録を参照した。
- 貯金表の計算条件は保存時にフォームが再生成され閉じるため、各操作前に `details` を再展開して対象欄が visible になるまで待つ手順に変更した。`node tools/test-web.mjs` は終了コード1だが、警告ライン保存後、開始残高 `1.5` の入力と「金額・日付は整数で入力してください。」表示を通過した。次の自動参照選択が非表示欄を待って停止したため、同じ展開手順を後続の参照・残高・日付・警告ライン操作にも追加した。この追加分を含む全体再実行は未実施。全体件数は未出力。
- **手取り判定 (b) の疑いが強い。** TASK-188 R1 の2賞与シードで「前年4〜12月の標準賞与累計なし（0円）を確認済み」をチェックした後、`select.take-home-bonus-insurance` に `ordinary` を選択した。選択欄の値は `ordinary` だが「年手取り 未計算」、理由「賞与の社会保険区分が未確認です」が残り、8秒待っても旧期待「手入力は未反映・自動概算」は現れない。例示0件、誘導0件。`node tools/test-web.mjs --take-home-layout` は終了コード1（`tools/test-take-home-layout-web.mjs:1377`）、総件数未出力。単なる区分未入力シードでは説明できない。選択後も未計算のため製品コードは変更しなかった。
- 再現箇所は `tools/test-take-home-layout-web.mjs` の TASK-188 R1、2賞与シードと `estimated()`。製品側の経路は `src/modules/take-home/take-home-view.ts` の `displayControls()`（画面での区分回答を `memory.confirmations.treatment` に格納）と `resolveDisplay()`、`src/domain/take-home-display-estimate.ts` の `resolveTakeHomeDisplay()`（回答を計算用コピーに適用）、`src/modules/take-home/take-home-guidance.ts` の `bonusShortage()` と `treatment-only` 理由生成、`src/domain/take-home-bonus-insurance.ts` の `confirmedBonusInsuranceTreatment()` / `bonusInsuranceBlockReason()`。次の手は同じシードで表示用回答と guidance 判定に渡る plan・scope を追い、選択値が未計算理由へ反映されない地点を確定すること。
- `git diff --check` と `node --check tools/test-savings-web.mjs` は終了コード0。②はWeb全体・手取り画面試験が未合格で未完了。指定の後続ゲートは再実行せず、今回の件数を過去記録で代用しない。①詳細・④・関連試験106件の出典特定は対象外。CI・Main統合・配備なし。

## 賞与区分「未計算」の停止原因診断（2026-12-27）

- 開始時 `work/TASK-212` HEAD `ff4004b6b091f3032cb9403408ba1c76b80f519f`、作業領域クリーン。GitHub connector で Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md` と共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md`、作業枝先頭 `ff4004b6b091f3032cb9403408ba1c76b80f519f` を確認。Git HTTPS 直接接続は失敗した。既存 TASK の経路と今回の診断・報告・push 指示を維持した。
- **停止原因は試験操作の欠落 (a)。** `tools/test-take-home-layout-web.mjs:1352-1358` の TASK-188 R1 二賞与（2026-02-25 と 2026-07-10、各500,000円、社保対象）・手入力社会保険料シードで、前年累計なしをチェックした後、`estimated()` は `tools/test-take-home-layout-web.mjs:1374-1377` で選択欄が空のときだけ `selectOption("ordinary")` を呼ぶ。一方 `src/modules/take-home/take-home-view.ts:634-637` は未確認でも画面の選択値を `ordinary` に初期化する（`bonusTreatmentSelect` は同ファイル `:278-304`）。そのため元の試験は `ordinary` と表示された欄を見て選択操作を飛ばし、確認済み回答を作らず概算表示を待っていた。「選択したのに残った」という前回解釈を訂正する。
- 診断用に `estimated()` の空値条件だけを一時的に外して `selectOption("ordinary")` を必ず発火させ、`node tools/test-web.mjs --take-home-layout` を headless Edge で実行した。終了コード1、総件数未出力だが、従来の `:1377` の概算表示待ちを通過し、前年累計を5,700,000円に変更した際の概算差、無関係な保存後の概算保持、画面離脱後の確認失効も通過した。次の停止点は別ケースの `:1451`、旧「入力例：あなたの金額ではありません」待ち。診断用の試験変更は戻した。別の小実験では Playwright `selectOption("ordinary")` が既に同じ値の select にも `change` イベントを1件発火させることを Edge で確認した。
- 状態経路: `take-home-view.ts:638-643` の change callback が `memory.confirmations.treatment={key:question.treatmentKey,value}` を代入し再描画を要求する。`resolveDisplay()` は `:560-576` でその memory を表示計算へ渡し、キー不一致時だけ消す。`take-home-display-estimate.ts:345-376` は前年累計を計算用コピーへ入れて scope と treatmentKey を作り、キー一致の回答を `plan.bonusInsuranceConfirmation` に設定する。`take-home-sync-layout.ts:250-267` は未計算時にこのコピーを guidance に渡す。`take-home-guidance.ts:449-488` の `bonusShortage()` と `take-home-bonus-insurance.ts:126-135,285-311` はコピーの確認 scope を参照する。選択を強制した実測で概算へ進んだため、この経路で選択値が失われる現象は再現しない。memory 内部値そのもののコンソール観測は行っておらず、概算成立と再描画後保持による間接確認である。
- 初期選択値 `ordinary` は TASK-209 の `42033a17666622411962c41c8ecee04a0f42befc` で導入され、条件付き試験操作は TASK-188 の `049480639f298fca7c170b46ab43a12cd81e1561` からある。TASK-210 の「未計算」表示整理の副作用ではなく、TASK-209 の表示初期値と既存試験の条件が組み合わさった停止。未確認なのに通常区分が選択済みに見える UI は製品側の紛らわしさとして残るが、今回の「選択後も未計算」について計算ロジック修正の根拠はない。修正案は進行役判断の下、試験側で表示値でなく明示的な区分確認操作を行い、未確認表示と確認済み状態の区別を検査すること。UI を直す場合は `take-home-view.ts:636` の未確認時初期値を空へ戻す方向を検討する（製品コード修正は今回行わない）。
- ①のモック比較全体、④、関連試験106件の出典特定、全体ゲートは今回対象外。次の手は `:1451` の別シード期待を現行画面に照合し、試験操作の修正範囲を決めてから全体ゲートを実行する。CI・Main統合・配備なし。

## ② 手取り画面検査の完走と貯金表の後続停止点（2026-12-27）

- 開始時 `work/TASK-212` HEAD は `fe03672bead70486aa31c048041becae8dc48be2`、作業領域はクリーン。既存 TASK と今回の試験修正・報告・作業枝 push 指示を照合した。`git fetch origin main work/TASK-212` は `.git/FETCH_HEAD` 書込拒否で、最新版・PR の今回の再取得はできなかった。前回の GitHub connector 照合記録は Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066`。製品コード変更なし。
- 手取りの `estimated()` は選択欄の表示値にかかわらず `ordinary` を明示選択するよう修正した。bfcache 復帰、給与欠落、生年月日別の表示は現行の「未計算」と入力誘導に合わせ、貯金表の明細を開いて保存済み給与を確認し、家計の見出しを「手取り（月）」へ更新した。`node tools/test-web.mjs --take-home-layout` は終了コード0で完走。出力された TASK-191、TASK-188、TASK-190 と受入6の各ケースが PASS。総件数の数値はハーネス未出力。
- 貯金表は設定欄の警告ライン、残高、参照、日付の操作前に再展開を確認し、保存ごとの再描画と revision 更新を待つよう変更した。旧無効値が参照切替後に保存値へ戻る現行挙動を検査し、再入力して整数エラーを確認した。収支明細欄も保存後に再展開するようにした。短縮診断の一時分岐・ログは削除済み。
- `node tools/test-web.mjs` は2回とも終了コード1。最初は警告ラインの完全一致ラベル待ち、修正後は参照切替時の残高復元期待で停止した。短縮診断ではその先の金額モード、内訳、繰り返し保存、月別変更を通過し、現行の単発予定フォームに切り替わる `tools/test-savings-web.mjs:428` の旧「取引日」欄待ちで停止（終了コード1）。現行フォームは「適用月」「名称」「金額（円、支出はマイナス）」を使う。全体件数は未出力で②は未完了。
- `npm test -- --reporter=dot --testTimeout=15000` は終了コード0、1,792/1,792件。`git diff --check` は終了コード0。全体試験未完走のため、指定された `--upstream-chain`・`--payroll-compact`・`--pending-edits`・`--task-209` の最終候補に対する再確認は未実施。短縮診断の `--upstream-chain` は終了コード0だが最終ゲート判定には使わない。
- 次の手は単発予定の旧編集・削除・日付検査を現行の予定フォームと保存モデルへ移し、貯金表から全体試験を再開すること。全体完走後に残りの個別ゲートを実測し、終了コードと件数を追記する。①全体・④・関連試験106件の出典特定は対象外。CI、Main統合、配備なし。

## ② 単発予定の整合化と複数タブ保存の停止点（2026-12-27）

- 開始時 `work/TASK-212` HEAD は `addb6c5111f6c18eb24d3cb2efaa69e56ea1a790`、作業領域クリーン。TASK の継続実装・報告・push 指示を照合した。`git fetch origin main work/TASK-212` は `.git/FETCH_HEAD` 書込拒否で、GitHub 最新文書・枝・PR は今回再取得できなかった。製品コード変更なし。
- 単発予定試験を現行の「適用月」「名称」「金額（円、支出はマイナス）」に変更。2024-02 の追加が月末日 `2024-02-29` と `monthSpecified` で保存されること、編集で `2024-03-31` へ変わること、削除で保存値から消えること、基準日以前の月を拒否し修正後に追加できることを確認した。日別表は月別集計表と分けて取得し、再読み込み後と peer タブで明細欄を開くよう更新した。診断用の一時分岐・ログは削除した。
- `node tools/test-web.mjs` は2回とも終了コード1、総件数未出力。2回目は単発予定、再読み込み後の月末185円、日別残高、警告ライン、CSVを通過し、peer タブの競合保存で旧期待「別の端末で更新」待ちに停止した。短縮診断では同じ停止を再現し、サーバー revision は19から20へ進む一方、peer の `#status` とナビ状態は「保存結果を確認できません。再読込して確定内容を確認してください。」となった。保存・競合処理の判定が必要なため、製品コードや競合期待は変更していない。
- `npm test -- --reporter=dot --testTimeout=15000` は終了コード0、1,792/1,792件。`npx prettier --write tools/test-savings-web.mjs` と `git diff --check` は終了コード0。全体試験未完走のため、指定の `--upstream-chain`・`--payroll-compact`・`--pending-edits`・`--take-home-layout`・`--task-209` の最終ゲート再実行は未了。②は未完了。①全体・④・関連試験106件の出典特定は対象外。CI、Main統合、配備なし。
- 次の手: peer の保存要求・応答とサーバー revision 20 の内容を照合し、競合処理の製品側問題か試験側の保存確認前提かを判定する。判定に基づき修正した後、Web全体試験と指定の個別ゲートを全件再実行する。

## ② 複数タブ保存競合の応答診断（2026-12-27）

- 開始時 `work/TASK-212` HEAD `dabe4e98df642849a765688443a82ec6883f5d32`、作業領域クリーン。通常権限での `git fetch origin main work/TASK-212` は `.git/FETCH_HEAD` 書込拒否、`git ls-remote` は github.com:443 接続失敗。診断後に承認された権限で fetch し、Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` と作業枝先頭の一致、Main と作業枝の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md` の差分なしを確認した。共通 Main は前回照合済みの `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` を参照。PR は今回再照合していない。
- `tools/test-savings-web.mjs` の peer タブへ診断用の応答ログだけを一時追加し、貯金表ケースを単独実行した。元タブの保存後、peer の `/api/save` は **HTTP 409、本文 `null`**。サーバー revision 19→20 は元タブの保存であり、peer の保存成功ではない。peer は旧期待「別の端末で更新」を8秒待ってタイムアウトし、前回同じケースで観測した `#status` とナビ状態は「保存結果を確認できません。再読込して確定内容を確認してください。」。診断実行は終了コード1、全件件数未出力。診断用の両試験ファイル変更は削除した。
- `/api/save` 成功時は合成サーバー `tools/test-web.mjs` と製品 Worker `src/sync/worker.ts` が `{revision}` を返し、`src/app/web/local-first/controller.ts` の `createHttpDiffTransport().send()` は `baseRevision + 1` と一致すると確認済みにする。30秒の `AbortSignal.timeout` はこの競合で発火していない。給与 `/api/diff` は `{newRevision}` と operation lookup、家計の自動保存は同じ outbox 確認経路を用いる。応答フィールドの取り違えや、成功応答を結果不明にした事象は今回の実測ではない。
- 競合応答の経路は `controller.ts` の `send()` → `outbox.ts` の 409 後 `checkOperation()` → `save-coordinator.ts` の `submitFull()`。409 は操作IDの先行成功の可能性を確認する設計だが、このケースでは peer の操作印のない revision 20 が返る。`outbox.ts` は full write の 409 後に未確定の inFlight を残すため、`submitFull()` は `meta.lastErrorMessage === "HTTP 409"` より先に `meta.inFlight` を確認し、最終的に結果不明エラーを投げる。`sync.ts` は `hasFullWrite()` を見て「保存結果を確認できません」を表示する。真正の競合を現行 UI が結果不明として扱う疑いが強く、旧期待を現行文言へ置換するだけでは意図した競合判定の検査にならない。
- 製品コード・恒久試験コードは変更していない。次の手は、進行役が製品側の 409 確認後の状態契約（競合の正式確定と、結果不明として再読込を促す境界）を決め、その範囲の修正を許可してから再検証すること。`node tools/test-web.mjs` の全件実行は途中停止（終了コード1、件数未出力）。指定の `--upstream-chain`、`--payroll-compact`、`--pending-edits`、`--take-home-layout`、単体、`--task-209` の今回候補に対する全ゲート再確認は未実施。②は未完了。①全体・④・関連試験106件の出典特定は対象外。CI・Main統合・配備なし。
## ② peer 競合検査の整合化と次の停止点（2026-12-28）

- 開始時 `work/TASK-212` HEAD は `ec8bd895cca1ec3b608b64ba49971052ea0c437e`、作業領域クリーン。`git fetch origin main work/TASK-212` は `.git/FETCH_HEAD` 書込拒否で今回のリモート最新照合はできず、ローカル `origin/main` は `5b6a5aa9cb84ae6222aca1a72db50c101aaef376`、`origin/work/TASK-212` は開始時 HEAD と一致。記録済み共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の前回照合を参照。既存 TASK と今回の実装・push 指示で継続した。
- `tools/test-savings-web.mjs` の peer 409 検査は、現行の「保存結果を確認できません。再読込して確定内容を確認してください。」を待ち、サーバー payload が元タブで確定したものと完全一致すること、peer の未確定値が保存されないこと、peer 再読込後に確定費目が DOM にあり未確定費目がないことを検査する形へ更新。製品コードと競合判定ロジックは変更していない。
- `node tools/test-web.mjs` を停止点ごとに再実行した。貯金表では、返済ファイルの現行案内文、廃止済み対象メンバー選択欄、取込フォームの同名「適用月」、再読込で閉じる明細欄へ試験操作を整合化。最終実行は終了コード1だが `TASK-112 savings: ... 409, offline OK` まで通過し、次の `checkCashflowRepayment()` の旧「返済案を作る」ボタン待ち（`tools/test-savings-web.mjs:761`）で停止。全体件数は未出力。現行の返済計画画面はフォームが初めからあり、自動保存なので、このケースの操作・保存応答検査を現行 UI/API に組み直す必要がある。内部ロジック不具合の証拠は今回得られていない。
- `npx prettier --write tools/test-savings-web.mjs`、`node --check tools/test-savings-web.mjs`、`git diff --check` は終了コード0。全体未完走のため、指示された `--upstream-chain`、`--payroll-compact`、`--pending-edits`、`--take-home-layout`、単体試験、`--task-209` の最終再確認と件数記録は未実施。②は未完了。次の手は返済計画ケースの旧ボタン・確認ダイアログ・保存回数の前提を、現行自動保存と現在の操作へ整合化して全体試験を再開すること。①全体・④・関連試験106件の出典特定は対象外。CI・Main統合・配備なし。

## ② 返済計画の自動保存整合化と競合後の停止（2026-12-28）

- 開始時 `work/TASK-212` HEAD は `014db1a350b5100d0f1b0b0e117c0c4b5cf88eff`、作業領域クリーン。GitHub connector で Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md` を読んだ。既存 TASK の適用経路と今回の継続実装・報告・push 指示を照合した。`git ls-remote` は github.com:443 接続失敗。GitHub PR 検索では TASK-212 の該当 PR は見つからなかった。
- `checkCashflowRepayment()` は現行の初期表示フォームを使い、「計算条件」「利息・返済日・月別設定」を開いて入力するよう更新。日・月額の自動保存を版確認で待ち、元本300円の保存時に POST 応答を遮断する。合成サーバーの保存値で月額150円、元本300円を照合し、遮断後も画面が確定済みとなることを確認した。旧「返済案を作る」「返済計画を保存」と確認ダイアログは使わない。貯金表の明細欄も表示後に開くよう更新した。連携の比較・金額試算の検査は残した。
- `node tools/test-web.mjs --actual-repayment` は終了コード1、件数未出力。返済案の自動保存と元本の応答遮断を通過した後、貯金表で連携保存を競合させると、サーバー revision は進むが保存 payload は変わらず、画面は「保存結果を確認できません。再読込して確定内容を確認してください。」と表示。画面の「再読込」を押してもナビ表示は古い v4 に留まり、サーバー v5 を待つ `waitNavVersion` が8秒でタイムアウトした。旧期待の「別の端末で更新されました」は現行挙動ではない。これは試験の旧操作だけでなく、真正の競合後に画面が確定版へ戻れない製品側の保存状態処理が疑われるため、製品コードは変更していない。
- `node tools/test-web.mjs` は終了コード1、全体件数未出力。TASK-112 の貯金表まで通過し、同じ返済計画の競合後の `waitNavVersion` で停止した。最終編集後の `--actual-repayment` 再実行も同じ停止点・終了コード1。`npm test -- --reporter=dot --testTimeout=15000` は終了コード0、1,792/1,792件。`npx prettier --write tools/test-savings-web.mjs`、`node --check tools/test-savings-web.mjs`、`git diff --check` は終了コード0。全体未完走のため指定の `--upstream-chain`・`--payroll-compact`・`--pending-edits`・`--take-home-layout`・`--task-209` の最終再確認は未実施、件数未確認。②は未完了。次の手は、競合時の outbox と「再読込」の状態契約を進行役が決め、製品側の修正範囲が許可された後に同じ停止点から再検証し、全体・個別ゲートを完走すること。①全体・④・関連試験106件の出典特定は対象外。

## ② 真正競合後の「再読込」診断（2026-12-28）

- 開始時 `work/TASK-212` HEAD は `a3603196f2e74e16eb13b2075c73707eaf795c8f`、作業領域クリーン。GitHub の Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` にある `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md` を照合した。GitHub の作業枝先頭も開始時 HEAD と一致し、TASK-212 の open PR は検索で見つからなかった。既存 TASK の経路と今回の診断・報告・作業枝 push 指示で継続した。
- コード経路: `src/app/web/sync.ts:546-564` の保留画面の「再読込」は、元の `SaveView` を渡して `load()` を呼ぶ。`src/app/web/sync.ts:1807-1860` の `load()` は保留中なら `flushNow()` の後に `exchange(localStorage)` で `/api/state` を取得する。ただし取得後、`src/app/web/sync.ts:1864-1867` は `view && localFirst.hasFullWrite()` の場合に `showPending(view)` へ戻り、`display()` を呼ばない。通常の `display()` で初めて `reconcileServerState()` とナビ版表示更新が行われる（`src/app/web/sync.ts:1012-1078`）。ナビの版は `ownConfirmedRevision()` から作る（同 `:680-689,:1078`）。
- 再現: `tools/test-savings-web.mjs:732-825` と同じ 320px の Playwright ケースで、返済計画の自動保存を確定し、貯金表で連携内容を確認して保存を押した。合成サーバーは別端末の先行確定として revision を 4→5 に進め、payload を変えず、こちらの `/api/save` に 409 を返す（`tools/test-web.mjs:701-723`）。画面の「保存結果を確認できません」を待ち「再読込」をクリックした。診断中だけ Playwright の request/response イベント、画面と IndexedDB を記録し、試験ファイルの診断差分は実行後に完全に戻した。
- 実測: 再読込後に `GET /api/state` が **2回発生し、どちらも HTTP 200・revision 5** を返した。1秒後もナビは `v4`、`#status` は「保存結果を確認できません」、貯金表 `.savings` は描画されず、返済連携の表示もなかった。IndexedDB の `syncMeta.serverRevision` は 4、`inFlight.kind` は `full`、`inFlight.status` は `ambiguous` のまま。`node tools/test-web.mjs --actual-repayment` は同じ `waitNavVersion`（`tools/test-savings-web.mjs:6-20,:824-825`）で8秒後にタイムアウトし、終了コード1・件数未出力。サーバーの v5 は v4 と payload が同じなので値の新旧差はこのシードでは測れないが、確定版が画面へ反映されず、端末の確定 revision も更新されていない。単なる版ラベルの描画漏れではない。
- 判定は **(b) 製品側の再同期・表示更新不具合**。`waitNavVersion` は可視の `.nav-sync-meta` が期待版で終わることを待っており、実際の可視テキストも v4 のため (a) セレクタ・待ち方の問題ではない。`src/app/web/local-first/outbox.ts:240-274` は full write の 409 後、操作未発見でも `inFlight` を残す。`src/app/web/local-first/save-coordinator.ts:130-132,:218-228` と `src/app/web/sync.ts:598-605` により結果不明の保留画面となり、上記 `load()` の保留分岐が v5 の描画を妨げる。設計上未確定操作を守る必要があるため、単純に `inFlight` を捨てる修正は提案しない。
- 影響範囲: 同じ `showPending(view)` を使う full write（貯金表連携に加え `src/app/web/sync.ts:581-605` の他画面の保存）で、409 または結果不明後に full write が残ると、保留画面の「再読込」はサーバーを読めても確定版へ進めない可能性がある。今回実証したのは貯金表連携の真正競合だけ。次の手は、進行役が「操作 ID 未発見の真正 409」と「送信結果不明」の分岐・破棄条件を定め、修正を別指示で許可した後、同じ競合、応答喪失、他画面の保留表示を回帰確認すること。製品・試験コードの恒久変更なし。①全体解決・関連試験106件の出典特定は対象外。

## ② 真正競合後の再読込：製品バグ確定と試験隔離（2026-12-28）

- 継続開始時の `work/TASK-212` HEAD は `417fd34a05f7fc5b2fc20e722c6fa92b6761706a`、作業領域クリーン、リモート作業枝と一致。GitHub の Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md` を再照合した。TASK-212 の open PR は見つからなかった。TASK 記録の既存経路と、今回の進行役からの実装・試験・報告・作業枝 push 指示で継続した。
- **確定方針:** `sync.ts` の `inFlight` 破棄条件は今回修正しない。再読込で最新版へ進む期待を削るなど、試験側の弱体化でバグを隠さない。不成功の保存を成功扱いしない既存の安全方針を維持する。②の「競合後の再読込」検査は製品バグのため **未通過** として他の試験から分離する。この1件を②の合格件数へ算入せず、製品修正後に復帰する。
- **再現手順（診断 SHA `417fd34a05f7fc5b2fc20e722c6fa92b6761706a`）:** 320px の返済計画画面で毎月返済額150円・元本300円を自動保存し、貯金表で返済連携を確認する。別端末の先行確定を模擬して合成サーバーの revision を v4→v5 に進め（payload は不変）、こちらの連携保存へ HTTP 409 を返す。「保存結果を確認できません」の保留画面で「再読込」を押す。診断用の観測コードは実行後に戻した。
- **実測:** `GET /api/state` は2回とも HTTP 200・revision v5 を返したが、1秒後も可視ナビの確定版は v4、`#status` は「保存結果を確認できません」、貯金表は再描画されなかった。IndexedDB の `syncMeta.serverRevision` は4、`inFlight.kind` は `full`、`status` は `ambiguous`。`waitNavVersion` は8秒でタイムアウトし、診断実行の終了コードは1、全体件数未出力。v5 の payload は v4 と同一のため値の新旧差はこのシードでは測れないが、確定 revision と画面の更新が止まることは実測済み。
- **原因経路:** `src/app/web/local-first/outbox.ts:240-274` は full write の409後、操作 ID が未発見でも `inFlight` を保持する。`src/app/web/local-first/save-coordinator.ts:130-132,:218-228` はその状態を結果不明として保留し、`src/app/web/sync.ts:1864-1867` は `/api/state` の取得後も `hasFullWrite()` なら `showPending(view)` に戻って `display()` を呼ばない。従って確定 v5 が取得されても `reconcileServerState()` と可視版更新に到達しない。未確定操作を保護するため `inFlight` の単純破棄は行わない。
- **影響範囲:** 貯金表の返済連携での真正競合は再現・実証済み。同じ full write の保留表示を使う他画面でも同種の結果不明または409で確定版へ進めない可能性があるが、他画面での再現は未実証。
- `tools/test-savings-web.mjs` は競合応答とサーバー payload 不変まで検査し、問題の再読込だけを TODO コメント付きで未通過として隔離する。後続の応答喪失・返済試算は新しいブラウザーコンテキストで続ける。製品コードは変更しない。修正後は同じ再読込検査を復帰し、真正競合・応答喪失・他画面の保留表示を確認する。①全体解決・関連試験106件の出典特定は今回対象外。
- **今回の試験結果と追加停止点:** `node tools/test-web.mjs --actual-repayment` は終了コード0。返済ケースの競合応答・payload 不変、別コンテキストでの応答喪失・再送なし・試算・320px 表示は通過した。ただし競合後の再読込1件は上記の通り未通過であり、この終了コードに含まれない。`node tools/test-web.mjs` は返済ケースの後、`checkDelayedCashflowConflict()` の旧「ホームで表示名を保存」操作で停止（終了コード1、全体件数未出力）。このケースは現行 Web 画面に人物表示名の textbox が存在しないため、試験操作が旧仕様だった。
- 追加停止点を切り分けるため一時的に同ケースの操作を現行の返済計画名の自動保存へ置き換えた。最初の `/api/save` の409を捕捉し、応答を保留したまま貯金表へ移ると、サーバーが v2 に進んでも可視ナビの v2 待ちが8秒でタイムアウトした（終了コード1、件数未出力）。既知の full write `inFlight` 保留による画面更新停止と同系統の製品内部問題が疑われる。未確定操作を守る条件や成功判定を試験側で緩めず、遅延409ケースへの診断用差分は戻した。**この追加ケースも未通過**。`node tools/test-web.mjs --upstream-chain`、`--payroll-compact`、`--pending-edits`、`--take-home-layout`、`--task-209` は全体試験に内部ロジック疑いの停止点が残るため今回の最終ゲートとして未実施。②は製品バグ以外の試験整合化を完走できておらず、完了判定しない。
- **次の手:** 進行役が追加の遅延409ケースを既知バグと同じ修正対象に含めるかを判定し、製品修正を別途許可した後、競合後の再読込と遅延409の双方を復帰・整合化して全体試験を完走する。その後に指定の個別ゲートの終了コードと合格件数を記録する。製品コード、同期状態の安全契約、①全体・関連試験106件の出典特定、Main統合・配備は今回変更しない。
- `npm test -- --reporter=dot --testTimeout=15000` は終了コード0、82/82ファイル・1,792/1,792件。`npx prettier --write tools/test-savings-web.mjs`、`node --check tools/test-savings-web.mjs`、`git diff --check` は終了コード0。全体 Web 試験と上記の個別ゲートを全件合格とは判定していない。

## ② 後続フェーズ：409 後の確定版採用と未確定操作の退避（2026-12-28）

- 開始時 `work/TASK-212` HEAD は `f660f903d5ef54e43d23252f3f3373726162db3e`、作業領域クリーン。GitHub 上の作業枝先頭と一致し、TASK-212 の open PR は見つからなかった。Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md` を照合した。TASK-212 の記録済み経路と、進行役の製品修正・試験・報告・作業枝 push 指示に従った。
- **一致判定:** 最新 `/api/state` の revision が full `inFlight.baseRevision` より大きい場合に限り判定する。サーバーの操作スタンプがあれば `operationId` と `baseRevision + 1` に一致したときだけ受理済みとする。スタンプがなければ `businessState` と `comparableJson` で正規化したペイロードを比較する。revision の進行だけでは成功扱いしない。後続の queued diff または端末内編集があれば、full の一致時でも編集を退避する。操作が送信中、別タブ所有、保留シリーズ、保存未検証などの場合は確定版への切替を保留する。
- **退避と確定版:** 既存 `pfp-local-first-v1` の `state` オブジェクトストアに `fullWriteArchive` キーを追加し、別の確定版スナップショットから厳密に分離した。退避項目には full 操作 ID・基点 revision・ペイロード・操作時刻、当時の localState、後続 queued diff、退避時刻、観測したサーバー revision を保持する。最新5世代を残し、同じ操作 ID は重複させない。保存世代と旧操作 ID のガードを通した IndexedDB の同一トランザクションで退避と確定版への置換を行い、失敗・競合時は `inFlight` を残す。成功後だけ outbox をクリアし、端末の確定版と revision を更新する。退避時は画面の `#status` と `console.warn` に「未確定の変更を端末に退避しました（N件）」を表示し、存在と保持件数を示す。端末データ消去時は退避も消去する。
- **復帰した回帰検査:** 貯金表連携の真正 409 で、再読込後のナビ revision、確定画面、退避通知、IndexedDB の退避1件、余分な再送なしを検査する。返済計画の遅延 409 は、A の409応答を保持中に B が新版を確定し、その後 A に409を渡す２ページケースへ更新した。A の再読込後に B の revision と計画名、退避通知、追加保存なしを確認する。両ケースの短縮実行は終了コード0。
- **他画面とハーネス:** 給与 `/api/diff`、家計自動保存、NISA 計画と試算、上流連携、オフライン副本を Web 検査の既存ケースで実行する。給与と家計の diff 競合は独立した経路であり、full write の退避条件を適用していない。NISA や他の full write で同種の遅延 409 を個別注入した実証は今回なく、同一の共通 full write 経路に対する保護までの確認である。旧 NISA 画面の廃止済み操作とホームの表示名編集は現行の試算欄・自動保存・家計の明示的競合選択へ置き換えた。拡大文字で極端に長い NISA 金額が切れる箇所は CSS の折返しを修正し、同じ画面幅検査を通した。
- **全体 Web の残存停止:** `node tools/test-web.mjs` は貯金表・返済の２つの 409、NISA、給与 `/api/diff`、家計、上流連携、手取り、端末副本を通過した後、最後の `checkOperationGates` で終了コード1。TASK-187 の「保留編集が解消した後に待機タブが進む」1件と「解決済み操作の後続差分を新基点で再送する」13件、計14件が失敗した。全体総件数はハーネスから未出力。代表の `resolved operation: 1: edits another tab added are settled with the operation` を単独実行しても `timed out waiting for rebased send`。さらに診断時だけ `controller.ts`・`idb-store.ts`・`outbox.ts`・`save-coordinator.ts`・`types.ts` を開始 SHA `f660f903d5ef54e43d23252f3f3373726162db3e` の内容として Vite に与えた同一ケースも、終了コード1・同じタイムアウトだった。診断用のコード変更は戻した。従って少なくともこの代表停止は今回の full write 修正に起因しない既存の別系統であり、14件全体の原因までは実証していない。操作ゲートを弱めて通した結果ではなく、②全体 Web 完走・全件合格は未達とする。

| 実測コマンド | 終了コード | 件数・結果 |
| --- | ---: | --- |
| `node tools/test-web.mjs --actual-repayment` | 0 | 貯金表連携の競合後再読込を含む出力2項目が合格。 |
| `node tools/test-web.mjs --delayed-cashflow` | 0 | 上記に遅延409を加えた出力3項目が合格。 |
| `node tools/test-web.mjs` | 1 | 対象２検査は合格。TASK-187 操作ゲート14件失敗。全体総件数は未出力。 |
| `node tools/test-web.mjs --upstream-chain` | 0 | 出力6項目が合格。 |
| `node tools/test-web.mjs --payroll-compact` | 0 | TASK-194 の PASS 出力52件。 |
| `node tools/test-web.mjs --pending-edits` | 0 | PASS 出力82件、TASK-171 保留編集の出力4項目。観測ログ1件は合格件数に含めない。 |
| `node tools/test-web.mjs --take-home-layout` | 0 | 出力8項目が合格。 |
| `npm test -- --reporter=dot --testTimeout=15000` | 0 | 82/82ファイル、1,796/1,796件。新しい一致判定・受理済み判定・退避保存・5世代上限の4件を含む。 |
| `node tools/test-web.mjs --task-209` | 0 | 64/64画面検査。 |
| `npm run typecheck`、`npx prettier --check`（変更コード）、`git diff --check` | 0 | すべて合格。 |

- **次の手:** 進行役へ今回の full write 系統２検査が合格したことと、全体 Web に残る TASK-187 の別系統14件を渡す。TASK-187 は既存 SHA でも失敗する代表ケースを起点に、保留シリーズから新基点へ進む条件を別タスクで診断・修正し、その後 Web 全体を再実行する。①の全体解決・関連試験106件の出典特定、独立レビューの手配、Main統合、配備は今回の対象外。

## ② 退避枠6件目の無通知破棄：差し戻し修正1回目（2026-12-28）

- 開始時の `work/TASK-212` HEAD は `9d62581f3633c68abad1769beaad43c74f5babc5`、作業領域クリーン、GitHub の枝先頭と一致し、open PR は見つからなかった。GitHub の Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md`、共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md` を照合した。既存 TASK の適用経路を維持し、独立レビューの不合格結果と進行役からの修正・試験・報告・作業枝 push 指示で再開した。`git fetch` は `.git/FETCH_HEAD` の書込拒否だったため、リモート照合は GitHub connector で行った。
- **差し戻しの確定実害:** 前候補 `7689bb90deab0cbdc707887f29e8b60f83e497ee` の退避スロットは最新5件に切り詰めるが、6件目に最古の未保存変更が消えることを通知していなかった。独立レビュー（Astra/Medium）は不合格。方針Aの5世代上限を維持し、破棄を明示する範囲に修正を限定した。
- **修正:** メモリ実装と IndexedDB 実装の双方で、保存トランザクションが扱った退避件数を切り詰め前に数える。画面の `#status` と `console.warn` に用いる文言は、6件目で「退避しました（5件）。退避枠の上限により、最古の未保存の変更1件を退避から破棄しました」と明示する。5件目以前と同じ操作 ID の置換では破棄通知を出さない。保存内容・5件上限・元の遅延409手順は変えていない。
- **6件目回帰:** `tests/task-202-save-coordinator.test.ts` に1件追加。退避入力101〜105円相当の5件から150を追加し、保持内容が102〜105＋150、101が退避から外れること、および5件目には「破棄」を出さず6件目には破棄1件を明示する通知文言を検査した。

| 実測コマンド | 終了コード | 件数・結果 |
| --- | ---: | --- |
| `npm test -- --reporter=dot --testTimeout=15000` | 0 | 82/82ファイル、1,797/1,797件。前回1,796件から+1件。 |
| `node tools/test-web.mjs --actual-repayment` | 0 | 返済比較と競合後再読込の出力2項目が合格。 |
| `node tools/test-web.mjs --delayed-cashflow` | 0 | 上記に遅延409を加えた出力3項目が合格。 |
| `node tools/test-web.mjs` | 1 | 返済・遅延409・NISA・上流連携等は通過。最後の TASK-187 操作ゲートで既知の別系統14件が失敗。全体総件数は未出力。 |
| `npm run build:sync`、`npm run typecheck`、変更2ソースの `npx eslint`、変更3ファイルの `npx prettier --check`、`git diff --check` | 0 | すべて合格。 |
| `npm run lint` | 1 | 既存のテスト・Webハーネスの指摘が残存。今回追加したテスト部分と変更2ソースには指摘なし。TASK-187 と同様に今回の修正範囲外。 |

- **次の手:** この修正候補と上記の証拠を進行役へ渡し、進行役の手配で独立レビューを再実施する。レビュー合格・TASK-212の他の未達条件が揃うまでは完了としない。TASK-187 の14件は別件として扱い、Main統合・本番配備は行わない。

## Main 起点のマージ候補と検証（2026-12-28）

- 進行役から候補 `6482f0a471d3d2d844dee80de1522ed5537afdb4` の独立レビュー合格と、Main 起点のマージ用ブランチ作成・検証・同ブランチへの push 指示を受領した。TASK ファイルの状態欄は依然 `BLOCKED`・レビュー待ちであり、本節は TASK 全体の DONE 判定や Main 統合を意味しない。
- `git fetch origin main work/TASK-212` 後、Project Main `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md` と候補側 TASK・報告を照合した。候補枝の先頭 `a5145c9588c212665b6d742c2d5a752357d299f7` は、実装候補 `6482f0a` にレビュー待ちの状態を記した文書コミットを重ねたもの。open PR は見つからなかった。共通 Main `971b7aa2bfbd0c268278f0a2c7d99c476e57b066` の `AGENTS.md`・`RULES.md` を同じ SHA で読んだ。既存 TASK の適用経路・合格条件は変更していない。
- `origin/main` から `merge/task212-into-main` を作り、`origin/work/TASK-212` を `--no-ff` でマージした。マージコミットは `c695ac2489dd9106512187f1e87041b471fe96d6`。`savings-view.ts` の衝突では、TASK-211 の世帯開始残高・世帯予測残高・世帯収支計算とガードを保持し、表示用 `budget` は候補側と同じ flat な本人情報とした。`readLiveBudget()` の `summary` は世帯計算に、本人情報と `portions` は flat な `budget` に使う。`missingIncome` は `!householdOpening && budget?.incomeYen === null` とした。未使用の `household` import は残していない。
- 候補側に残存していた lint 17 件は、試験データの型付け、Promise 戻り値、数値の文字列化、Web ハーネスの未使用・未定義参照を動作を変えずに修正した。報告書に混在していた改行 1 行も正規化し、`git diff --check` を通した。依存パッケージは `npm ci` で導入し、検証後に作業用 npm キャッシュを削除した。

| マージ候補での実測コマンド | 終了コード | 結果 |
| --- | ---: | --- |
| `npm run typecheck` | 0 | 型エラーなし。 |
| `npm run lint` | 0 | 指摘なし。 |
| `npm run build` | 0 | アプリとルートランチャーを生成。 |
| `npm run format:check` | 0 | 対象ファイルは整形済み。 |
| `npm run verify:launcher` | 0 | ランチャーの鮮度 PASS。 |
| `npm test -- --reporter=dot --testTimeout=15000` | 0 | 83/83 ファイル、1,821/1,821 件。`tests/task-211.test.ts` の世帯機能と `tests/task-204.test.ts`・`tests/task-202-save-coordinator.test.ts` の TASK-210/212 系を含む。 |
| `node tools/test-web.mjs --actual-repayment` | 0 | 返済比較、競合後再読込、試算、320px 表示を通過。 |
| `node tools/test-web.mjs --delayed-cashflow` | 0 | 遅延 409 と退避・後続確定版の表示を通過。 |
| `node tools/test-web.mjs --savings-actuals` | 0 | 貯金表の月次予測と実績境界、入力・再読込の画面操作を通過。 |
| `git diff --cached --check` | 0 | マージコミット前に確認。 |

- Web 検査の直接実行には `dist/sync`・`dist/test-only` が必要なため、`npm run build:sync`・`npm run build:web`・`node tools/build-web.mjs --synthetic` を先に実行した。最終の指定 2 検査はいずれも終了コード 0。世帯機能の実ブラウザ操作は今回個別には行っておらず、TASK-211 の DOM・計算単体試験で確認した。Web 全体試験と TASK の残りの受入項目は本節で合格扱いにしない。
- 反映: `merge/task212-into-main` への push は終了コード 0。push 後の `origin/merge/task212-into-main` とローカル HEAD は報告コミット `43ce932d5bde43092506a4a04d0c543043510f74` で一致した。Main は `5b6a5aa9cb84ae6222aca1a72db50c101aaef376` のまま。
- 次の手: 進行役へマージコミット SHA とこの検証結果を渡し、TASK 状態と独立レビュー記録を照合してもらう。Main への push・本番配備・DONE 記録は行わない。
