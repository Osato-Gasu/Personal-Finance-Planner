---
schema: 1
id: TASK-090
title: "最後のカテゴリを無効化しても予算の費目一覧を開けるようにする"
kind: fix
status: DONE
mode: strict
risk: normal
owner:
branch: work/TASK-090
touches_paths: ["src/modules/budget/budget-view.ts", "tests/**", "tools/test-portable-build.mjs", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-090.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：本人試用・開発PCのMainバッジ・通常プロファイル表示を後確認"
shared:
---

# TASK-090｜最後のカテゴリを無効化しても予算の費目一覧を開けるようにする

- 対象：Personal-Finance-Planner。照合基点 main `4e7837a5a3d22f4b409ad492dc0c33ac43eb8ebf` の AGENTS.md、PROJECT、BACKLOG、正式TASK・枝／PR、製品資料とコード。共通適用・読取：ai-dev-workflow `55f2f921f3d5bc4e617593c375a0ba1f4f15d5c0` の AGENTS.md／RULES.md（新方式）。先行TASKなし。TASK-088の割合入力・丸め、TASK-089のEdge試験棚卸しとは別。既存固定TASKに遡及しない。
- 方式：共通DEV-03（未指定時は担当セッション方式）。独立実装レビュー要。予算画面の復旧手段と、表示修正で費目やカテゴリの保存状態が変わらないこと、成果物同期を固定候補と証拠で確認する。独立設計レビューとは別。
- READYは記録の確定のみ。着手GO、担当／実行環境の手配、push、製品へのMain統合の許可確認と発注は運航。今回の記録PRでは製品・試験・配備を変更しない。

## 根拠と対象

- [REQUIREMENTS §6.1](../../product/REQUIREMENTS.md) はカテゴリの無効化を認め、費目が所属していれば移動または無効化を求める。`tests/budget-store.test.ts:136–145` は最後の有効カテゴリを無効化しても費目が残ることを明示的に検査する。`src/domain/state.ts:1088–1090,2152–2158,2814–2817` はこの状態を許可する。仕様どおりの無効化そのものは不具合ではない。
- `src/modules/budget/budget-view.ts:852–862` の通常操作で、費目のある唯一の有効カテゴリを無効化できる。:966–978 は追加フォームだけを有効カテゴリ0件時に除外するが、:1019–1029 は費目を残したままカードを生成し、:1348–1352 が編集フォームを作成する。フォームを開く前から :1046 の `required(activeCategories[0], "active category is missing")` が例外となり、費目一覧の描画が完了しない。合成値でソースの該当分岐を評価し、1カテゴリ→0でこの例外、別に有効カテゴリが残る対照で当該例外なしを確認。ブラウザーでの正式再現・修正後試験はこれから。
- 修正対象は有効カテゴリ0の画面表示とフォームの成立条件。カテゴリを自動作成／再有効化したり、残存費目を削除／移動したりして表示を通さない。既存の追加・編集時の有効カテゴリ必須ルール（`state.ts:3036–3048`）、無効化・集計・保存形式・割合精度を変えない。

## 受け入れと確認

1. 合成の有効カテゴリ1件に費目を登録し、画面で最後のカテゴリを無効化する。画面を再表示・再読込しても予算画面と費目一覧が例外なく開き、元のカテゴリ・費目・所属・保存値が残る。新規費目の追加や有効な移動先を要する編集を誤って可能にせず、追加／編集にはカテゴリを追加または有効化する必要があると分かる。
2. 画面内でカテゴリを再有効化すると、従来どおり費目を表示・編集できる。有効カテゴリが残る対照と、カテゴリも費目もない初期状態で既存表示と操作を維持。追加・編集や集計の新仕様は入れない。
3. 変更箇所の合成試験（既存予算ストアの該当テスト＋隔離ブラウザーで無効化→一覧→再読込→再有効化、および対照）。15分目安、準備・片付け込み1回50分上限。画面はVM既定、Projectで必要なWindows `file://` と起動確認は指定環境・隔離プロファイルで行う。実データを使用しない。既存 `merge_check` と必要な配布HTMLの同期を維持、完了後の回帰巡回は個別合否にしない。

## 実装の着手

- 独立実装レビュー：要。同じ候補 SHA と試験原票で、有効カテゴリ0件からの画面復旧、費目・カテゴリの保存状態、追加・編集の条件と配布 HTML の同期を確認する。
- 着手解釈：有効カテゴリがなくても費目カードを表示し、カテゴリを追加または有効化するまで追加と編集を保留する。保存済みの所属・値を保ち、隔離ブラウザーで無効化・画面遷移・再読込・復旧と対照を確認する。
- 担当セッション方式。Project Main `cd5ef1efd02e01cbe57d9a7ba72b28b42b9a35b7` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md` と記録 PR #129 を照合。共通の適用版・着手時の最新読取版は `55f2f921f3d5bc4e617593c375a0ba1f4f15d5c0` の `AGENTS.md`・`RULES.md`。並行作業枝・実装 PR・当該 worktree は照合時点でなし。初回1、自力修正1、所定の支援5の最大7候補。
- 依頼を受けた担当セッションが、登録ノートPCの TASK 専用 `checkout`・`tmp`・`evidence` で実装と自己検証を担当する。ブラウザーは登録 Windows ゲストの隔離 Edge で `file://` に起動し、合成データを使う。正式な独立レビューは実装・検証に関わらない GPT-6.3 Astra／Medium を指定の読み取り専用 CLI で手配する。
- 依頼により実装・レビュー起動を許可。試験と独立レビュー等の門を通過後、同じ担当が `work/TASK-090` の push・製品 PR 作成・Main 統合・統合後確認・DONE 記録 PR の作成と統合を行う。本人試用の待機は一貫対応の指示に従い省く。専用作業木・一時試験資源は、統合後確認と証拠保全の後に撤収する。

## 候補と試験環境での停止点

- 初回 `73f72528c00417a0b9ae341bd3d5084d3241d6ab`（tree `0066b759d4551dbcde5c14436d1e8f27e94612c5`）｜担当セッション｜対象80件・全904件・`merge_check` 合格、Windows の隔離 `file://` 試験は未判定｜製品起因の候補失敗・自力修正・支援枠の消費なし。再開地点は同じ候補による隔離 Windows ブラウザー試験。
- `npm test -- tests/budget-domain.test.ts tests/budget-store.test.ts` は2ファイル80件、`npm test` は43ファイル904件。`npm run typecheck`、`npm run lint`、`npm run format:check`、`npm run verify:launcher`、`git diff --check cd5ef1efd02e01cbe57d9a7ba72b28b42b9a35b7 HEAD` と合わせてすべて終了0。配布 HTML の SHA-256 は `da9e159c21dacacd368beeafa36b76f2cb60d052713c516e9751ee8e9fe3128d`。原票は `73f7252-merge-check.log` と `candidate-identity.log`。試験区切りの共通読取版は `55f2f921f3d5bc4e617593c375a0ba1f4f15d5c0` の `AGENTS.md`・`RULES.md`。
- 登録済み Windows VM は SSH の `guest.ps1 hostname` が `WINGUEST`、終了0。システムディスク `C:` の空きは0バイト。専用2 GiBディスクは OS が認識したが、Windows がボリュームを列挙せず、再走査後も `There is no volume associated with this partition.`。専用領域の構成は終了1、`node tools/test-portable-build.mjs --task-090` の Windows 実行は0件。専用ディスクは取り外し・撤収し、既存の VM と保存領域は保全した。原票 `vm-disk-recovery.log`、`vm-volume-enumeration.log`、`vm-disk-cleanup.log`。
- Alpine VM の隔離 Chromium 158.0.8127.107 は起動できた。`file://` は製品の Windows 条件により対象画面に到達せず、通常の HTTP を使った補足試験もゲストのシリアル接続拒否で未判定。原票 `alpine-chromium.log`、`alpine-http.log`。ゲスト内の TASK 専用の合成試験資材は接続回復後に片付ける。
- Windows 試験の全件合格が揃うまで、正式な独立実装レビューと push・製品 PR・Main 統合・統合後確認・DONE 記録を保留。再開時は隔離 Windows VM で合成用プロファイルを書き込める領域を確保し、上記候補で `node tools/test-portable-build.mjs --task-090` を実行する。手動 CI・PR ウォッチは未実施。候補と試験原票は TASK 専用領域に保全した。

## 完了・統合後確認

- 最終候補 `9ff2b5008a29a4d1c81cba063591b658bdb5e2fd`（3／7）は旧候補 `f7b15fa90ddc09a3b8bdabbabc86890320210b2f` と TASK-092 DONE統合後の Main `b68d1483ece142b3568f3ee972ff7902852f2271` を結合したもの。製品と隔離Windows試験の入力7ファイルは旧候補と一致。対象試験80件・全体904件、型・lint・書式・ビルド・launcher検査は終了0。
- 正式独立再レビューは GPT-6.3 Astra／Medium・読み取り専用・ephemeral、必須指摘0件、任意1件。CI [run 49016742770](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49016742770) は同じ候補SHAで合格。[製品PR #130](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/130) の統合SHAは `2b5835d2dfd129a4ac9b1dceecd6875c728ebe6b`。統合treeと候補treeは一致。
- 統合後の対象試験80件とlauncher鮮度は終了0。Windows隔離ゲストのEdge・file://で合成試験5件が合格し、最後のカテゴリ無効化、一覧、再読込後の保持、再有効化と対照を確認した（browser_exit=0、host_exit=0）。ゲストは担当起動PIDを確認して正常停止・解放。証拠はTASK専用 evidence の `2b5835d-postmerge.log`、`2b5835d-windows-file.log`、`2b5835d-vm-release.log`。
- ノートPCの指定Mainバッジの対象HTMLを統合版へ更新し、SHA-256 `da9e159c21dacacd368beeafa36b76f2cb60d052713c516e9751ee8e9fe3128d` を照合。旧HTMLは専用 evidence に保全。共用Windowsゲストが他作業で起動中だったため接続せず、本人の2026-12-13継続指示で許可された代替として、ノートPCのTASK専用新規Edgeプロファイルからバッジ対象の同一HTMLを直接 file:// 起動し、合成試験5件・終了0。プロファイルを照合し通常プロファイル・実データを使用しない。bat自体は実行していない。証拠 `2b5835d-host-badge-target.log`、`2b5835d-badge-handoff.md`。
- **user_trial（後確認TODO）**：本人試用、開発PC側のMainバッジ確認、通常プロファイルでの見え方。今回の隔離確認をこれらの実施済みとは扱わない。TASK-091は候補7／7の不合格停止を維持。共通規定は適用版 `55f2f921f3d5bc4e617593c375a0ba1f4f15d5c0`、統合後の最新読取版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60` の `AGENTS.md`・`RULES.md`。
