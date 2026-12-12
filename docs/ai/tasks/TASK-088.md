---
schema: 1
id: TASK-088
title: "予算の本人負担割合を小数4桁まで正しく丸めて保存する"
kind: fix
status: DONE
mode: strict
risk: normal
owner:
branch: work/TASK-088
touches_paths: ["src/modules/budget/budget-view.ts", "tests/**", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-088.md"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: "なし"
shared:
---

# TASK-088｜予算の本人負担割合を小数4桁まで正しく丸めて保存する

- 対象：Personal-Finance-Planner。設計照合は main `663db85697a366db5674ef054e81c6e3d32e4a33` の AGENTS.md、docs/ai/PROJECT.md、BACKLOG、既存TASK・公開枝・PR、製品資料。共通読取・適用版：ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の AGENTS.md／RULES.md（新方式）。既存の適用済み条件は遡って変更しない。先行TASKなし。
- 独立実装レビュー：要。PROJECT の `strict_when`（端数処理）に該当。固定・試験済みの候補と証拠で、入力と丸め・全5経路・無効入力時の非保存・既存の継承／保存単位を照合する。設計レビューとは別。
- 新規作業は共通 DEV-03 に従う。方式未指定時は担当セッション方式。READY は記録のみ。着手 GO、担当・端末の手配、実装、候補 push、製品 Main 統合の許可確認はそれぞれ運航（ぴぴ）。本記録PRでは製品・試験・配備を変更しない。

## 対象と根拠

- `src/modules/budget/budget-view.ts:150–152` の `basisPoints` は 10進入力を `Number` にして100倍し丸める。入力 `1.005` が変換に届くと100.49999999999999から100bpになり、10進の中間値を切り上げた101bpと一致しない。対象は世帯既定（:631）、カテゴリ個別の追加・編集（:741、:858）、費目個別の追加・編集（:1127、:1412）の5経路。現行画面のフォームによっては入力制約が丸めより先に働くため、全経路で誤保存が再現済みとは扱わない。
- `src/modules/payroll/payroll-view.ts:219–225` から揃えるのは「非負の10進表記・小数4桁以内」という入力規則のみ。給与の時間外倍率は10000倍で、実際には `Number` も使っている。予算では正確な10進→整数bpへの変換を行い、給与側の換算式は流用・変更しない。
- 既存 [REQUIREMENTS §6.3](../../product/REQUIREMENTS.md)、[CALCULATIONS §3](../../product/CALCULATIONS.md)、[DATA_MODEL](../../product/DATA_MODEL.md) の3階層の優先順位、整数0〜10000bpと、その後の円配分を維持する。給与の雇用保険端数の TASK-077、返済の TASK-085、切替の TASK-087 とは別。

## 受け入れ条件

1. 5経路とも、0〜100の、整数または小数1〜4桁の10進表記を扱う。保存は1bp単位（1%=100bp）のまま。小数第3・4桁は10進として最も近いbpに丸め、中間値は上へ。`1.0049→100bp`、`1.005→101bp`、`1.0051→101bp`、`0→0bp`、`100→10000bp`。変換に二進浮動小数の丸め誤差を持ち込まない。整数分解等の実装方法は担当に任せる。
2. 小数5桁以上、必須欄の空欄、指数表記等の非対象書式、0未満・100超を保存しない。範囲は丸め前に判定する（例：`100.0001` を100%に丸めて通さない）。どの欄の何が不正か分かる形で案内し、既存値と保存状態を保つ。継承モードの非対象欄は検証・保存しない。
3. HTML の `step` 等と JavaScript の入力制約を一致させ、許容値が実際の入力・操作で保存でき、不許容値を無言で丸めない。既存の増減ボタンで使う増減量・表示・再読込、世帯→カテゴリ→費目の継承、保存形式、予算配分計算を維持。給与や他画面の数値入力、既存記録の再計算・データ移行は対象外。既存の単一HTML配布物は Project 既定どおり製品変更と同期する。

## 確認

- 変更箇所のみの合成試験。上記の境界値、5桁・指数・空欄・範囲外を変換／入力で確認。該当5操作の実フォームで `1.005` または同等の中間値が通り、保存後・再読込後に `1.01%` 相当であること、不正入力では保存なし、継承に戻すと上位の値を使うことを確認する。フォームの `step` によりイベントが届かない経路も確認対象。既存の増減操作と既存整数bpの対照を含める。実データは使わない。
- 試験は15分目安、準備・片付けを含め1回50分上限。画面の対象確認は VM 既定。正式な Windows `file://` 条件がある項目は Project の指定環境・隔離プロファイルで確認し、Linux VMで代用合格にしない。製品候補に既存の `merge_check` と必要な起動確認を適用し、完了後の回帰巡回は別で合否に使わない。

## 実装の着手

- 着手解釈：本人負担割合を有効な5欄の送信時に10進として丸め、1bp単位で保存する。変換と入力の境界値に加え、5欄それぞれで中間値の保存・再読込と不正入力の非保存を確かめ、既存の継承、増減、円配分を保つ。
- 担当セッション方式。Project Main `c1d47848a27dfcceb9f410faaedc298e75707fbe` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md` と TASK-088（READY、設計PR #124）を照合した。適用版と着手時の最新読取版は ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。並行する実装枝・PR・担当セッションは確認されなかった。
- 依頼を受けた担当セッションが登録ノートPCの専用 worktree で実装・自己検証し、合成データで対象フォームと Windows の隔離 `file://` 起動を確認する。初回、自力修正1回、所定の支援5回で上限7候補。手配・環境・証拠の問題では製品修正枠を消費しない。
- 依頼により、実装・試験と別の読み取り専用 Codex CLI（指定 `gpt-6.3-astra`／medium、`--ephemeral`）の独立レビュー起動を許可。疎通は終了0。必須指摘0件、試験合格、記録条件充足の後、このPCの認証で作業枝の push・PR 作成・Main 統合・統合後確認・DONE 記録 PR の統合を行う。本人試用の待機省略を明示された一貫対応。実データ・配備・公開は対象外。

## 候補履歴

- 初回 `f2f0e618719d58ce7311851c8e5783e6585b2655`｜担当セッション｜対象3ファイル119件は終了0、全体は902/904件・終了1。負担割合の欄を作る時点で未設定のカスタム妥当性を消していたため、家計簿の既存描画試験が2件失敗。自力修正では妥当性の消去を個別負担が外れた時に限定する。
- 試験に入る区切りの共通読取版は `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。製品要件 §6.3 の従来の入力単位の文言に対し、固定された TASK-088 の受入条件で予算の入力精度だけを変更する。配分の優先順位、保存単位、円配分を照合する。

## 自力修正候補の試験と停止点

- 自力修正版 `b50f2311e1422305d1c31545499e1a3772879617`（tree `3e3c72c51f0802c4efb89cabb985c9d78346b64c`）｜担当セッション｜対象127件・全体904件合格、隔離 Windows の対象フォーム試験は試験器で中断｜製品の不合格は確認していない。自力修正1回を使用、支援5枠は未使用。
- `npm test -- tests/budget-domain.test.ts tests/budget-store.test.ts tests/numeric-input.test.ts tests/task-064-negative-take-home.test.ts` は4ファイル127件、`npm test` は43ファイル904件。`npm run typecheck`、`npm run lint`、`npm run format:check`、`npm run verify:launcher`、`git diff --check c1d47848a27dfcceb9f410faaedc298e75707fbe HEAD` と合わせて全て終了0。候補から取り出した変換処理の補足確認は16件・終了0。原票は `b50f231-merge-check.log`、`b50f231-conversion.log`。
- Windows ゲスト WINGUEST（QEMU＋WHPX）の Edge `158.0.4370.61` で、配布 HTML SHA-256 `1f098cf55812b40a6a7e210ddb60faf7846a6ad6171a66867fb64ca4b2d864d6` と隔離プロファイルを照合。`node tools/test-portable-build.mjs --task-088` は世帯既定の境界・拒否時の保存世代・再読込・±0.1ポイントの13件を通過。カテゴリ編集欄を開く試験の locator に「編集」と「刻み幅の詳細設定」の2件が一致し、スクリプトは終了1。カテゴリ以降を含む正式試験は未判定。原票は `b50f231-windows-vm-2.log`。
- 切り分け用の一時コピーでは、編集欄の選択範囲をカード直下の `details` に絞る予定だった。SSH の接続が `Connection closed by 127.0.0.1 port 45922` で終了255。既定の `guest.ps1 'hostname'` も終了255で、試験器の補足実行は未実施。製品の固定条件・判定・正式な試験器は変更していない。
- GitHub にある本 TASK の状態は READY、候補はローカル。固定された5操作の確認が揃うまで正式な独立実装レビューと反映を保留する。再開地点は隔離 Windows VM の接続回復、DEV-03 に従った試験器の扱いの確定、5操作と継承の再確認。統合・DONE・CIは未実施。
- 独立事前レビュー `codex exec -m gpt-6.3-astra -c model_reasoning_effort="medium" --sandbox read-only --ephemeral` は CLI 終了0、製品の必須指摘0件。試験器の編集欄の選択範囲を指摘。境界値確認の補充は、着手解釈の「各欄で境界値」という記述に基づく。固定された「確認」の範囲を正しく表すよう着手解釈の文言を明確化した。公式判定は Windows 試験完了後に同一候補で行う。原票は `b50f231-preliminary-review.log`。試験・事前レビュー時の共通読取版は `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。

## セレクター是正の再開

- 独立実装レビュー：要。前候補の正式試験が中断した5経路と、試験器の変更範囲・期待値・製品差分の不変を、全試験後の同じ候補 SHA で確認する。事前照合は `b50f231-preliminary-review.log`。製品には必須指摘がなく、カード内の編集 `details` と刻み幅設定の `details` が同時に選ばれる試験器の問題を特定済み。
- 同じ担当セッションへの継続指示を受領。`b50f2311e1422305d1c31545499e1a3772879617` を試験対象の親とし、記録だけを追加した直系の `d78e2ef1c7c181f11e82c7948e0f86b95d6e2a6a` から、試験器の編集対象をカード直下に限定する。期待値・操作・判定条件は維持する。試験・証拠の単発是正で通算3候補（上限7、残り4）。通常の自力・支援枠は消費せず、総上限により残る支援5段のうち最大4段まで。
- 再開時に Project Main `c1d47848a27dfcceb9f410faaedc298e75707fbe` の入口・Project・Backlog・TASK・枝・PRを照合。適用版と最新読取版は共通規定 `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。5経路の隔離 Windows 試験、対象・全体試験、読み取り専用かつ ephemeral の正式独立レビューを継続指示どおり実施し、全条件合格時に同じPCから反映する。製品不具合が確認される場合は、別途固定の修正条件を照合する。

- 試験・証拠の単発是正 `eb099edd27d5951b54b91519e1f9fde4de94c828`（tree `6b0c4caf85166cbb93dc27c113d3e6e9dc10afb9`）｜対象127件・全904件・`merge_check` 合格、Windows 試験と正式独立レビューは未実施｜再開地点は隔離ゲストの接続復旧後の5経路試験。試験器の編集欄・見出し・フォームをそれぞれ親の直下だけに限定。前候補からの `git diff --exit-code b50f2311e1422305d1c31545499e1a3772879617 eb099edd27d5951b54b91519e1f9fde4de94c828 -- src Personal-Finance-Planner.html` は終了0。
- `npm test -- tests/budget-domain.test.ts tests/budget-store.test.ts tests/numeric-input.test.ts tests/task-064-negative-take-home.test.ts` は127件、`npm test` は904件、いずれも終了0。型、lint、書式、launcher の同期、差分検査も終了0。共通読取版は `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。原票 `eb099ed-merge-check.log`。
- ゲストの登録経路を一度調査。QMP `python qmp.py status` は `running`、終了0。ループバックの SSH 待受けがある一方、`guest.ps1 hostname` は `Connection closed by 127.0.0.1 port 45922`、終了255。共用ゲストでは試験用アカウントのロックが先行作業でも観測されていた。既存の試験と認証設定を維持し、その場では復旧できなかった。隔離 Edge の実行予定は `node tools/test-portable-build.mjs --task-088`。原票 `resume-vm-preflight.log`、`eb099ed-vm-status.log`、転送前の照合 `eb099ed-browser-inputs.log`。
- 是正 SHA で5経路の終了0を確認できていないため、正式な独立実装レビュー、push・PR・Main統合・統合後確認・DONE記録は保留。CIとPRウォッチも実施していない。

## SSH 復旧後の再開と候補試験

- 継続指示により同じ隔離 Windows ゲストを再使用。`guest.ps1 hostname` は `WINGUEST`、終了0。Project Main `c1d47848a27dfcceb9f410faaedc298e75707fbe` と共通適用版・最新読取版 `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`／`RULES.md` を照合した。
- 試験対象 `eb099edd27d5951b54b91519e1f9fde4de94c828` は変更せず、合成データの `node tools/test-portable-build.mjs --task-088` で5操作と関連回帰の19件が合格、終了0。隔離 Edge は 158.0.4370.61。HTML SHA-256 `1f098cf55812b40a6a7e210ddb60faf7846a6ad6171a66867fb64ca4b2d864d6` を確認。`eb099ed-win-edge.log` に保全。
- 反映の各段階では今回の隔離 Windows ゲストで同一版の `file://` 起動と5経路、登録ノートPCでは専用バッジから取得した同一版・分離プロファイル・5経路を確認する。範囲は今回の継続指示と判断委任に基づく。通常の本人プロファイルおよび実データは使用しない。開発版のノートPCの専用バッジは19件・終了0。
- ゲストのシステム領域の空きが不足したため、本 TASK 専用2GiBディスクを接続し、合成用ボリュームの識別と起動・試験を確認した。既存の Edge 配置および VM は変更せず、専用ボリュームでの対象19件も終了0。`vm-task088-disk.log`、`eb099ed-win-edge-dedicated-disk.log`。
- 指定 CLI の正式レビューを同じ候補で完了。第1回は最新規定の原票提示不足で未確認、第2回は依頼文の候補IDの誤記により未確認。第3回は Git から直接取得した完全 SHA と共通最新版の原票を渡し、GPT-6.3 Astra／Medium、読み取り専用、ephemeral、CLI 終了0、`APPROVED`、必須指摘0件・任意指摘0件。試験・製品候補は各回で同一。`eb099ed-formal-review-3.log`、`eb099ed-formal-review-3-rules-check.log`。

## Main 統合と統合後確認

- [製品 PR #125](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/125) の先頭 `eb099edd27d5951b54b91519e1f9fde4de94c828` を固定して、このPCの認証で統合。製品の Main マージ SHA は `a7a6b5e5a7861e61e770c2346332d59159d5b850`。基準 Main と試験済み候補が親で、統合 tree `6b0c4caf85166cbb93dc27c113d3e6e9dc10afb9` は候補と一致。共通規定の統合時の最新読取版は適用版と同じ `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。
- リモートから新たに取得した PR 先頭と統合 SHA の両方を検証した。隔離ゲストの `node tools/test-portable-build.mjs --task-088` とノートPCの TASK 専用バッジで、配布HTMLと隔離プロファイルを照合し、世帯既定、カテゴリ追加・編集、費目追加・編集、継承・増減など各19件・すべて終了0。統合版 HTML SHA-256 は `1f098cf55812b40a6a7e210ddb60faf7846a6ad6171a66867fb64ca4b2d864d6`。統合後の原票は `a7a6b5e-main-vm-edge.log`、`a7a6b5e-main-local-badge.log`。
- 手動 Governance CI は起動せず、PR ウォッチも使用していない。終端の `guest-cleanup.log` と `notebook-badge-cleanup.log` で、合成用ディスクの切り離しと専用バッジ領域の撤収を確認。試験・レビュー・統合証拠は TASK 専用 evidence に保存した。
