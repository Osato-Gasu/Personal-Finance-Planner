---
schema: 1
id: TASK-217
title: "計算・計画6画面の固定サマリーをコンパクトにする"
kind: fix
status: DONE
mode: strict
risk: high
branch: work/TASK-217
verification: PASS
runtime: PASS
ci: 未実施（workflow_dispatch のみ。必須検査は隔離チェックアウトで合格）
shared: a95f6d44aceed52af127d53c4ecb3cdd4f691559
---

# TASK-217｜計算・計画6画面の固定サマリーをコンパクトにする

- 独立実装レビューは要。本番配備を含むため、試験済み候補の6画面の表示・操作と、確立済み経路での事前バックアップ・一回配備を確認する。
- Main 基準は `4aa26ace00fb33212567a0c321bc600933c22316`。TASK-216はDONE。TASK記録・リモート枝・PRを照合し、空いているTASK-217を採番。共通規定の読取・適用版は `Osato-Gasu/ai-dev-workflow@a95f6d44aceed52af127d53c4ecb3cdd4f691559` の `AGENTS.md`・`RULES.md`。担当セッション方式。
- 着手解釈。Web共通の固定カードだけを圧縮する。PCで3列・各カードはラベルと金額を左右一行、390pxで3列・上下二行と44px以上。既存の内訳ボタンを視覚で識別でき、ホバー・フォーカス中も全桁が読める。固定領域の境界を強め、他のレイアウト、金額や保存・計算を維持する。
- 合成データで給与・手取り・家計簿・NISA計画・返済計画・貯金表の2幅の変更前後と操作を測定し、Project必須検査で回帰を確認する。隔離したローカルHTTP入口を使い、本番への試験データ投入は行わない。
- 許可。依頼を受けた担当が実装、作業枝push・PR、Main統合・DONE記録、本番D1バックアップと確立済み経路での一回配備を行う。D1の書き込みは対象外。本人試用を待たず統合と本番配信確認まで進める依頼。

## 候補の確認と統合

- 候補 `1d26772f6c9b1712567dcda059ce0c43789488a7` は PC 1440px で左右1行、390px で上下2行。両幅とも3列で、給与は46px（内訳ボタン44px）、残り5画面は44px。変更前の給与はPC約80px、390px約76px。合成データの6画面で表示値は一致し、給与3カードはフォーカス・ホバー・タップ時も全額が読めた。6画面×2幅の修正前後24枚と、給与の内訳操作8枚を非公開の作業領域に保管。
- 終了コード0。npm ci、build、build:sync、typecheck、lint、format:check、npm test（84ファイル・1,843件）、verify:launcher、git diff --check、2幅×6画面の専用測定、Webのテーマ・画面回帰（64表示と赤字・警告2幅）。
- 終了コード1。Web全体の端末設定待ち、家計簿レイアウト試験の月換算文言、ポータブル試験の残業設定待ちは、基準Mainでも同じ箇所で再現。停止箇所以降の一括通過は未確認。390pxはWindows Edgeの表示幅を指定した確認。iPhone Safari実機は未確認。
- DEV-04 独立実装レビュー（Codex GPT-6.3 Astra／Medium）は候補の同一SHAに対してPASS、必須指摘0件。[PR #325](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/325) を候補SHAに固定してマージ。統合Main `868a72c5ac87a9e4efb89a1f6f8eb574a0d07f23` は候補とツリー差分なし。統合後のtypecheck、verify:launcher、build:sync、2幅×6画面の合成データスモークは終了コード0。

## 本番配備

- このPCでTASK-204から保管されているWrangler本番設定を照合。配備前のD1リモートエクスポートは終了コード0、64,326バイト。バックアップとハッシュは非公開の作業領域に保管。本番D1への書き込みなし。
- 統合Mainから1回配備し、終了コード0。Version IDは `966bd910-de6a-45e0-b216-b5e4c9bc1492` から `0f8f66dc-d77c-4c4e-a384-efc991688725` へ更新（100%）。
- 本番の `/`、`/index.html`、`/sw.js`、`/manifest.webmanifest`、`/api/health`、`/api/state`、配備したJSとCSSはすべて302からCloudflare Accessのログイン画面の200へ遷移。認証後の本番画面は未確認。
