---
schema: 1
id: TASK-221
title: "家計簿周辺UI整理（REQ-0356 分割C）"
kind: feat
status: DONE
mode: strict
risk: medium
branch: work/TASK-221
verification: PASS
runtime: PASS
ci: 未実施（workflow_dispatch のみ。必須検査は隔離チェックアウトで合格）
shared: a95f6d44aceed52af127d53c4ecb3cdd4f691559
---

# TASK-221｜家計簿周辺UI整理（REQ-0356 分割C）

- 仕様の正本は READY 固定の設計票 [`REQ-20261231-0356-PFP-01`](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/a1fd1517b8762ff0b9518e0aa1c14e00a55d297a/docs/ai/tasks/REQ-20261231-0356-PFP-01.md)（`a1fd1517b8762ff0b9518e0aa1c14e00a55d297a`）。本 TASK の対象は引き渡し順 C（家計簿周辺UI整理）のみ。
- 基準 Main は `d46323744834a560c73471332ddc6e6cf272b894`（TASK-220 DONE）。TASK記録・リモート枝・PRを照合し、空いている TASK-221 を採番。
- 共通規定の読取・適用版は `Osato-Gasu/ai-dev-workflow@a95f6d44aceed52af127d53c4ecb3cdd4f691559` の `AGENTS.md`・`RULES.md`。指揮実装方式（速度モード）。取りまとめ、実装（GPT-6.2 Sol／Medium）、独立実装レビュー（GPT-6.3 Astra／Low、別セッション）を分ける。
- 独立実装レビューは要。家計簿のモード切替・計上日設定の統合（承認済み支出スケジュール・同期gate・再描画mount再開を含む）・カード分離・割合刻みリンク撤去に及ぶため。修正の往復は最大1回で、同じ実装役が行う。残る場合は止めて依頼者へ報告する。
- 正確さの水準は、合成データの PC 1440×900 と 390×844 で R-48 の該当全観点を測定し、確定済み正本モック（MD5 `172847172030947269e770618f92befd`）と実画面スクショを見比べて判定すること。
- 範囲外。分割 A（全画面フォーカス／ヘルプ）、分割 B（家計簿フラットテーブルとデータ互換の境界＝TASK-220 裁定の案 B 条件）、計算ロジック、入口・認証、本番配備。
- 維持する動作。TASK-218・TASK-219・TASK-220 の全修正、承認済み計上日／不定期支払いの例外、オンライン・pendingなし・revision／競合gate、`editor.requestRender` 後の再mount、給与側 existingDetail mount、sidebar 余りの同一計算。
- 許可。実装、作業枝への push と PR、Main 統合、統合後スモーク、DONE 記録。本番配備と本番 D1 の操作は対象外。
- 着手解釈。家計簿の「詳細集計／簡易集計」切替を外枠付き・適切な左右パディング・選択中のみ塗りつぶしのセグメントボタンへ整え、カード内の「▶ 手取り連携・計上日の設定」とカード外最下部に裸で出ている「▶ 収支表への生活費の計上日」を前者1か所へ統合し枠外の重複要素を削除する。割合入力欄の下に残っている「刻み」リンクを全体割合・行詳細から完全撤去し、「▶ 負担割合」と「▶ 手取り連携・計上日の設定」を独立した折り畳みカード（他画面と統一した余白・カード構成）へ分離する。

- 実装担当の照合。共通規定 `a95f6d44aceed52af127d53c4ecb3cdd4f691559` の `AGENTS.md`・`RULES.md` と設計票 `a1fd1517b8762ff0b9518e0aa1c14e00a55d297a` を照合。詳細／簡易切替に外枠と左右パディングを付け、選択中のみ塗りつぶす。負担割合と手取り連携・計上日の設定を独立した折り畳みカードへ分け、計上日設定を手取り連携カード内へ1か所に統合して枠外重複を削除する。手取り入力は `form` 属性で既存フォーム送信を維持しつつ計上日保存を分離し、オンライン・pending・revision／競合 gate・再描画後の再配置・給与側 `existingDetail` を保持する。全体割合・行詳細・カテゴリ編集の「刻み」リンクのみ撤去し、±操作と他画面ステッパーは変更しない。

## 候補と判定

- 候補1 `017845f52d6f73b003cc549ae221cbcd07217e07`（GPT-6.2 Sol／Medium）。
- 独立実装レビュー（GPT-6.3 Astra／Low、別セッション）は製品実装の修正必須指摘 0 件・任意指摘 0 件。指摘の 2 件（iPhone Safari 実機確認、Windows `test:portable` の隔離 Edge 終了失敗）はいずれも本人実機範囲および基準 Main と同一箇所で再現する既知事象（TASK-220 同様）のため、取りまとめ役が実害基準で合格（PASS）と判定。

## 候補1の確認

- 終了コード0。`build`、`build:sync`、`typecheck`、`lint`、`format:check`、`verify:launcher`、`git diff --check`、`npx vitest run --testTimeout=30000`（84ファイル・1,864件）、`node tools/test-web.mjs --task-218-layout`（2幅 PASS）、`node tools/test-budget-layout-web.mjs`（PASS）。
- 合成データ、Edge、PC 1440×900・390×844 で正本モック（MD5 `172847172030947269e770618f92befd`）と実装画面を目視比較し、設計票の R-48 分割 C 該当観点（2・5・6、7の測定可能範囲）に「なっていない」観点が残っていないことを確認。
- 既存の `npm run test:portable` および `--upstream-chain` は基準 Main（`d4632374`）と同一箇所で終了コード1（既知事象）。
- 未確認。iPhone Safari 実機、本人試用、本番配備。

## 統合

- [PR #335](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/335) を候補1の SHA（`017845f52d6f73b003cc549ae221cbcd07217e07`）に固定してマージ。統合 Main は `ad2d0ea11dadd850cb5db22767a54eac4f7d88b6`、候補1とツリー差分なし。
- 統合後スモークは終了コード0。`typecheck`、`verify:launcher`（539,421 bytes）、`build:sync`、`build-web --synthetic`、`npx vitest run --testTimeout=30000`（84ファイル・1,864件）、`node tools/test-web.mjs --task-218-layout`（2幅 PASS）、`node tools/test-budget-layout-web.mjs`（PASS）。
- 本番配備は対象外。依頼者が別途ノート PC 経路で手配する。
