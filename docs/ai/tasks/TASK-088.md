---
schema: 1
id: TASK-088
title: "予算の本人負担割合を小数4桁まで正しく丸めて保存する"
kind: fix
status: ACTIVE
mode: strict
risk: normal
owner:
branch: work/TASK-088
touches_paths: ["src/modules/budget/budget-view.ts", "tests/**", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-088.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "候補の試験と独立実装レビュー"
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
