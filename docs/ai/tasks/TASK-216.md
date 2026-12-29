---
schema: 1
id: TASK-216
title: "給与サマリーの内訳表示で金額が隠れる不具合"
kind: fix
status: DONE
mode: strict
risk: high
branch: work/TASK-216
verification: PASS
runtime: PASS
ci: 未実施（workflow_dispatch のみ。必須コマンドは隔離チェックアウトで合格）
shared: a95f6d44aceed52af127d53c4ecb3cdd4f691559
---

# TASK-216｜給与サマリーの内訳表示で金額が隠れる不具合

- 基準 Main は `00215a2c420d8d8414d7fbbf0c46873d5cf7983d`。TASK-215までの記録、作業枝、公開中のPRを照合して採番。
- 共通規定の読取・適用版は `Osato-Gasu/ai-dev-workflow@a95f6d44aceed52af127d53c4ecb3cdd4f691559` の `AGENTS.md`・`RULES.md`。担当セッション方式。
- 独立実装レビューは要。公開を伴うため、試験済み候補と配備前バックアップ・一回配備の手順を対象とする。
- 正確さの水準は、合成データのPC幅と390pxで給与3カードの金額が内訳表示中も全桁読めること。手取り3カードの見切れも確認する。
- 許可は依頼に基づき、実装、作業枝へのpushとPR、Main統合とDONE記録、本番D1のバックアップ、確立済み経路で一回の配備。本番D1への書き込みは対象外。
- 着手解釈。給与のボタン行と金額行を分け、44pxの操作領域、内訳の開閉、金額自体と計算・保存を保つ。合成データのVM描画と既存試験で確認する。

## 候補1の確認

- Debian VMのChromiumで、1440×900と390×844の給与3カードをキーボードフォーカス・マウスホバーで測定。基準版は12/12でボタンと金額が重なり、候補では0/12。内訳の表示と44px以上のボタン、金額がカード内に収まることを確認した。
- 同じ2幅の手取り3カードは金額がすべて枠内で、カード上に内訳トリガーはない。両幅・両状態の給与画像と手取り画像、測定ログを非公開作業領域の証拠として保管。
- 終了コード0: npm ci、build:sync、typecheck、lint、format:check、npm test、verify:launcher、git diff --check。専用の画面測定は修正前1、修正後0。

## 統合と本番確認

- 独立実装レビュー（Codex GPT-6.3 Astra／Medium、読み取り専用）は、候補 `f7f92d113cb853c556d8bdc031482fe767931052` に対してPASS、必須指摘0件。手取りは計算済み金額で再測定し、両幅とも月平均・年額・年控除の3金額が枠内。
- [PR #323](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/323) を候補SHAに固定してマージ。統合 Main は `5615ec45b5f737fd948b75899a7654d8de84f102`、候補とツリー差分なし。
- 統合後スモークは `typecheck`、`verify:launcher`、`build:sync` と、VMの給与・手取り2幅で終了コード0。
- TASK-204の本番用Wrangler設定を用いた。配備前の本番D1エクスポートは終了コード0、64,326バイト。バックアップ本体とハッシュは非公開の作業領域に保管。D1への書き込みなし。
- Mainの成果物を1回配備し、終了コード0。Version IDは `0702690c-93f2-4773-ba02-e1abae9df971` から `966bd910-de6a-45e0-b216-b5e4c9bc1492` へ更新（100%）。
- 本番の `/`、`/index.html`、`/sw.js`、`/manifest.webmanifest`、`/api/health`、`/api/state`、配備したJSとCSSはすべて302からCloudflare Accessの200へ遷移。認証後の本番画面は未確認。画面上の受入は合成データを使ったVMで確認した。
