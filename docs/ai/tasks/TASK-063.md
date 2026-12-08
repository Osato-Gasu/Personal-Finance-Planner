---
schema: 1
id: TASK-063
title: "HTTP旧保存の初回起動を検証・是正する"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-063
touches_paths: ["src/app/app.ts","src/data/month-end-storage.ts","tests/month-end.test.ts","tests/migration-repository.test.ts","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-063.md"]
verification: PASS
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "なし。報告 #8 は反証済み（誤判定）で本TASKを閉じる。是正は不要。回帰試験 tests/month-end-http-load.test.ts 追加済み。"
shared:
---

# TASK-063｜HTTP旧保存の初回起動を検証・是正する

報告 #8。[分割と共通条件](../drafts/confirmed-fixes-20261208.md)。

**独立実装レビュー：要。** 起動・データ移行。実装へ進む場合のみ、実入口と保存境界に限定して確認。 正式な候補SHAと受入・回帰の証拠を照合する。別TASKの固定条件は変更しない。

## 範囲・合格条件

運航報告は「HTTP初回起動時に移行saveが排他外で失敗」。一方、現行 `app.ts:118,247–256` の実配線では `MonthEndStorage.getItem` が旧値を現行キーから読ませる（`month-end-storage.ts:151–157,202–205`）。その場合 `StorageRepository.load():71–74` はメモリ内移行のみ。raw旧キーのsave分岐を直接呼んだ単体試験はHTTPの反証・立証にならない。実利用者の残存・件数は不明。調査のために実ストレージ・利用者調査・テレメトリを行わず、既存互換性は残す。
1. 運航の原票で実行版／配布物ハッシュ、入口、初期状態、エラーの出所を照合し、実アプリHTTP経路の合成v9と代表旧版を、現行キーなしの使い捨て領域で確認。現行有効v10優先、破損v10は旧版へ自動降格しない。初回読取、正規初回保存・再起動、旧バイト、ゲート通過と世代を観測。原票を照合できない場合はバグ修正は開始しない。
2. 旧版の配布物だけの問題なら現行コードを変更せず版と影響範囲を記録。現行で確認できなければ未確認のまま（回帰試験は提案可）。実入口で確認できた場合のみ同じTASKに正確な経路・原因・変更箇所を明記し、別途設計レビューとGOを得て修正。起動読取りは更新なしで成功し、書込が必要な場合だけ既存ゲート・世代、正常確定後の成功表示に従う。旧データ削除・初期化・無条件再試行なし。#7後半の例外をこの再現へ流用しない。

## 共通の実施条件

- 基準：Project Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`。入口・PROJECT・BACKLOG・関連コードを照合。共通Main読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（AGENTS.md／RULES.md）。新規TASKはProjectの直接適用経路。開始・再開・引継ぎと所定の区切りの最新版照合、既存固定経路の維持、正式採番／作業枝／許可の再照合は運航が担当。既存ルールの改訂なし。担当・方式の途中変更はDEV-03の正規引継ぎで可能。単一書き手、証拠と既存枠を保全する。
- 検証：各受入と関連回帰は合成のみ。固定した候補のProject既定 merge_check（型・lint・format・全体試験・launcher鮮度・差分確認）、正規ビルドと生成単一HTMLを照合。同版の原票・起動経路・試験実行有無を記録。コード変更を入れるTASKはノートPC Windows標準Edgeの隔離プロファイルで既定のポータブル確認と対象の代表操作。バッジの登録済み自宅PC／ノートPCと3段階・管理PCをProject／DEV-05の通常条件で照合する。実機でだけ実証すべき事項は自動試験で代用しない。本人操作の要否もProjectに従い、実データや通常プロファイルでの検証は不要。
- 保存スキーマ、制度ルールの出典・適用期間、既存端数規則、データの分離と保全、外部通信なしの単一HTMLを維持。補助試験・配布物はこのTASKの変更に必要な分だけ。前提と違う実装・仕様が見つかれば影響部分だけ設計へ戻し、独立なTASKは続行。設計レビューは実装レビューではない。本人の実装GO、push／PR・統合等の許可は別。運航の手番であり、本記録は発注しない。

## 2026-12-08 原票照合の完結と閉じる判断（本人決定 12:15／13:13／13:15 JST）

### 着手解釈（共通 15fa4c63cca667a12c1e68e1d16f99a649a47c6f の新規定に基づく）

本変更は記録と試験のみで、製品コードは変えない。変えること: ①本TASK記録と設計 confirmed-fixes-20261208.md の #8 の扱いを「反証済み（誤判定）」へ更新して本TASKを閉じる。②報告 #8 の反証を固定する回帰試験 tests/month-end-http-load.test.ts を追加する。守る既存動作: 製品の起動・保存・移行の全動作（差分は製品に触れない）。合格条件: Project 既定 merge_check（typecheck・lint・format:check・test・verify:launcher・git diff --check）の全項目合格、追加回帰試験の合格、および反証の3点（load() の最初の分岐が到達条件を吸う／旧キー分岐は MonthEndStorage 経由で旧キーを読めない／合成実測で fatal なし）が記録と試験で検証可能なこと。修正枠・候補は未消化のまま（製品修正は不開始）。この記載は着手GO・操作許可の代わりではなく、本人決定（13:15 JST）が push・PR・main 統合を別に許可している。

### 原票の確定

- 出所: 2026-12-08、ウェブ版 Gemini（Pro）による main 3d3092de の中核10ファイルの静的精査指摘21件のうちの1件。実行・実測はなく、実行版ハッシュ・観測初期状態・エラー実観測の運行原票は存在しない（本人決定 13:13 JST の提供）。原票は指摘文と、根拠として推論された配線の主張のみ。
- #8 原文（要旨行）: 「month-end-storage：書込ゲートを経由しない StorageRepository の保存が例外になり、起動・保存が不能になる組み合わせ」
- 対象コードの同一性: 3d3092dee295436e0caa8bb39b414cf441fc1a1f ↔ 5c984dd89c5ddee659efb32efeb61b6d27fb637f（照合時の origin/main）の差分は docs/ai/PROJECT.md のみで、製品コード（src・tests・配布HTML・package.json・tools）は同一。引用行番号（app.ts:250-253、month-end-storage.ts:202-205、storage-repository.ts:71-79）は 3d3092de で実在を確認。

### 対応付けと反証の要旨

主張のうち生成と呼出し（MonthEndStorage を作り mountReady() へ、load() を write の外で呼ぶ、getItem(STORAGE_KEY) が #legacy を返す）は実配線どおり。save 分岐への到達と排他外例外は不成立:
1. **最初の分岐が到達条件を吸う。** StorageRepository.load()（storage-repository.ts:71-74）は getItem(STORAGE_KEY) が非 null の時点で return し save を呼ばない。旧キーが存在する限り #legacy は非 null（month-end-storage.ts:79・151-157）なので、主張の到達条件（封筒無し＋旧キーあり）は必ず最初の分岐に吸われ、save を呼ぶ旧キー分岐（storage-repository.ts:74-126）に到達しない。
2. **旧キー分岐は MonthEndStorage 経由で旧キーを読めない。** MonthEndStorage.getItem は現行キー以外を常に null で返す（month-end-storage.ts:203）。仮に getItem(STORAGE_KEY) が null でも（旧キー皆無のとき）、旧キー分岐の getItem(v9〜v1) はすべて null で load() は null を返して終わる。save はどの入力でも発生しない。
3. **合成実測で fatal なし。** 主張の到達条件そのもの（封筒無し＋合成 v9 のみ／封筒無し＋TASK-052 以前の平文 v10）を、現行配布物・HTTP 入口・隔離使い捨てプロファイルで再現: 起動読取で書込みなし、初回遷移で正規ゲート経由の保存（monthly:v1 封筒 generation=1、legacy witness に旧バイト、旧バイトは SHA-256 で前後不変）、再読込は正常。fatal 画面は保存バイトの破損・封筒不整（別原因・fail-closed・降格なし）でのみ再現。
4. 版の変遷でも同じ: MonthEndStorage の全履歴（1328e89／ecee35f／08ec69b／84f8338）で getItem のガードは同一。TASK-052 以前（例: 4816f7c）は生 localStorage 直結で、旧キー分岐の保存先にゲートが存在しないため「排他外」は起こらない。
5. 「排他外では保存できません。」（month-end-storage.ts:211-217）の発生源は製品経路に存在せず、既存単体試験の直接呼出し（tests/month-end.test.ts:302）だけが発生源。

### 版照合と審査の取り扱い

- 適用版: 共通 79e2878ca74b3a555bcfcf2167eba7cee79b6b03（設計固定時に記録済みの読取版）。本作業時の最新読取版: 共通 15fa4c63cca667a12c1e68e1d16f99a649a47c6f（AGENTS.md・RULES.md。着手解釈の新設と返却確認の整理を確認し、本記録に反映）。固定仕様・合格条件・許可・適用版は変更していない。
- 独立実装レビュー: 要件は「実装へ進む場合のみ」。本変更は記録と試験のみで製品修正に進んでおらず、risk_paths（src/domain・src/rules・src/data・docs/product・配布HTML・package.json・.github）に触れないため適用外とする。
- CI: 起動条件は workflow_dispatch のみの運用のため本PRでは起動しない（front matter の ci: NOT_REQUESTED のまま）。merge_check はローカルで全項目を実行する。

### 証拠

- 合成検証（実データ不使用・使い捨て領域と隔離使い捨てプロファイルのみ。実体パスは公開記録に書かない）: ドライバログ・cases.json・SHA256SUMS.txt・画面PNG・コンソールログを公開記録外の専用領域に保全。主要物の SHA-256: driver.log `803342499e3f7ea277496418f7864f5abc0c487267d9acc5673b6f4f22e613d7`、cases.json `e71749262b73839af4cfe5d22765c4301646e05fb1d89ba29d7d27378bd54997`、実行版（root launcher＝dist と同一）`ed996051f5140c03149dfe14ed7866e97bf6aa088919b65c5a595bb1e6e417bb`、旧配布物（4816f7c の Personal-Finance-Planner.html、Git blob `6fab975c42e486b5754e3f9c57ce7ca27e32c1fc`）`581155bbc51d5b928a56c0fad6c4bb7883c505a145c29f6510981c7d3356fb26`、合成 v9 `7c0c8dd6d8afb4472e7b2703b2df5b81f69606b64ea763c1eb4a7d0568f6b5c0`、合成平文 v10 `f77cf9e63a882a7be1064aa6a6fc89e0d00086aa3f868868da66fd84bdbf8d55`。恒久保全が必要なら運航が非公開の専用領域へ移す。
- 既存試験: tests/month-end.test.ts 11/11 合格（npx vitest run、2026-12-08）。npm run verify:launcher PASS（root launcher の鮮度）。

### 回帰試験の追加と実際の変更物

- 追加: tests/month-end-http-load.test.ts — MonthEndStorage を StorageRepository の保存先に渡した状態で、旧キー（v9）が存在しても load() が保存せず例外を出さないこと（メモリ内移行のみ・旧バイト不変・現行キーと保存封筒を作らない）、ラッパー経由で旧キーが読めないこと（現行キー以外は null）、その後の正規ゲート経由の保存が成功し旧バイトを保持すること（封筒 generation=1、legacy witness に v9 バイト）を固定する。
- 実際に変更する物: docs/ai/tasks/TASK-063.md（本記録）、docs/ai/drafts/confirmed-fixes-20261208.md（#8 の扱い）、tests/month-end-http-load.test.ts（新規）。front matter の touches_paths に挙げた製品ファイル（src/app/app.ts、src/data/month-end-storage.ts、tests/month-end.test.ts、tests/migration-repository.test.ts、tools/test-portable-build.mjs、Personal-Finance-Planner.html）は変更しない。設計の固定版 b2e8dde5（design/confirmed-fixes-20261208 枝）は不変で、本更新は main 側の現行版に対するもの。設計内の TASK-064〜070 へのリンクは、各記録が各TASKの工程で main に載るまで main 上で未解決になる。
- 閉じる判断: 報告 #8 は反証済み（誤判定）。是正は不要。TASK-063 を DONE で閉じる（本人決定 2026-12-08 13:15 JST、push・PR・main 統合の許可を含む）。
