---
schema: 1
id: TASK-219
title: "全画面のフォーカス枠最適化と？ヘルプのインライン展開化（REQ-0356 分割A）"
kind: fix
status: DONE
mode: strict
risk: medium
branch: work/TASK-219
verification: PASS
runtime: PASS
ci: 未実施（workflow_dispatch のみ。必須検査は隔離チェックアウトで合格）
shared: a95f6d44aceed52af127d53c4ecb3cdd4f691559
---

# TASK-219｜全画面のフォーカス枠最適化と？ヘルプのインライン展開化（REQ-0356 分割A）

- 仕様の正本は READY 固定の設計票 [`REQ-20261231-0356-PFP-01`](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/a1fd1517b8762ff0b9518e0aa1c14e00a55d297a/docs/ai/tasks/REQ-20261231-0356-PFP-01.md)（`a1fd1517b8762ff0b9518e0aa1c14e00a55d297a`）。本 TASK の対象は引き渡し順 A（全画面 focus/help 共通部品）のみ。裁定 Q2 および R-48 受入観点の A 該当項目・TASK-218 回帰観点を変更せず適用する。
- 基準 Main は `2557193f20e824dc1519ab30a2315b193276e0b4`（TASK-218 DONE）。TASK記録・リモート枝・PRを照合し、空いている TASK-219 を採番。
- 共通規定の読取・適用版は `Osato-Gasu/ai-dev-workflow@a95f6d44aceed52af127d53c4ecb3cdd4f691559` の `AGENTS.md`・`RULES.md`。指揮実装方式（速度モード）。取りまとめ、実装（GPT-6.2 Sol／Medium）、独立実装レビュー（GPT-6.3 Astra／Low、別セッション）を分ける。
- 独立実装レビューは要。全画面のフォーカス・ヘルプ共通部品に及ぶため。修正の往復は最大1回で、同じ実装役が行う。残る場合は止めて依頼者へ報告する。
- 正確さの水準は、合成データの PC 1440×900 と 390×844 で R-48 の該当全観点を測定し、確定済みモックと画面を見比べて判定すること。
- 範囲外。分割 B（家計簿フラット化・データ互換）および分割 C（家計簿周辺 UI 整理）、計算ロジック、入口・認証、本番配備。
- 維持する動作。TASK-218 の単位 flex 分離・ラベル間隔・社会保険6欄ステッパー撤去・DOB参考表示・黄色バッジ非追従・sidebar 余り参照元・詳細 2/1 列・旧手動連携境界、意図的モーダル説明、キーボード操作とアクセシビリティ属性。
- 許可。実装、作業枝への push と PR、Main 統合、統合後スモーク、DONE 記録。本番配備と本番 D1 の操作は対象外。
- 着手解釈。クリック／タップ時のフォーカス枠強調を入力フォーム（`input` / `select` / `textarea` と数値フレーム `focus-within`）のみに限定し、非入力要素（`?` ヘルプ、`summary`、一般 `button`、サイドバー項目・リンク、セグメント扱い radio）はポインタ操作時に不要な枠を出さず `:focus-visible` のみ控えめなリングを表示する。`?` ボタンの正方形・基準線揃えを整え、通常の `?` ヘルプ表示をラベル／発火元直下のインライン展開へ統一して後続入力・ステッパーへの被りをなくす。

## 候補と差し戻し

- 候補1 `0f94b00426c821b3b239805f2b1076dd349ce49d`（GPT-6.2 Sol／Medium）。独立レビュー（GPT-6.3 Astra／Low）FAIL、必須2件・任意1件。給与の `?` ボタンに 44×44px の外側四角枠が上ズレして描画される問題、ポータブル版（`file://`）で汎用 `button:hover:not(:disabled)` が `.help-icon` を上書きし濃緑の四角背景が出る問題、390px タップ直後の水色矩形ハイライト。同じ実装役へ1回目の修正を差し戻した。
- 候補2 `6d930a3887216d4855729c6a909e37de5bb6eb17`（同じ実装役）。3件すべてを解消（44×44px の操作領域を維持したまま円形アイコン周囲にリングを描画し中心差最大 0.008px、ポータブル版の汎用 hover から `.help-icon` を除外、`-webkit-tap-highlight-color: transparent` 適用）。別セッションの独立再レビュー（GPT-6.3 Astra／Low）は PASS、必須0件・任意0件。

## 候補2の確認

- 終了コード0。`build`、`build:sync`、`typecheck`、`lint`、`format:check`、`verify:launcher`、`git diff --check`、`node tools/test-web.mjs --task-218-layout`、`npx vitest run --testTimeout=30000`（84ファイル・1,861件）。
- 合成データ、Edge、PC 1440×900・390×844、4配色（Slate/Navy/Mono/Forest）で全8画面を実測。ブラウザ主試験640件・補助試験14件通過。通常ヘルプと給与結果ヘルプ46件のインライン展開で入力・ステッパーとの交差矩形0件。
- Windows の隔離済み `file://` で給与通常ヘルプ・結果ヘルプ・hover・クリック直後・ポインター離脱後・Escape・数値枠強調を両幅で確認（押し下げ 65.17px、外側矩形背景なし）。
- 設計票の R-48 分割 A 該当観点は、正本モック（MD5 `172847172030947269e770618f92befd`）との比較で、測定できた範囲に「なっていない」観点は残っていない。
- 既存の `npm run test:portable` および `--payroll-noop` / `--payroll-compact` は基準 Main と同一箇所で終了コード1（残業刻みの表示待ち等、既知事象）。
- 未確認。iPhone Safari 実機、本人試用、本番配備。

## 統合

- [PR #331](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/331) を候補2の SHA（`6d930a3887216d4855729c6a909e37de5bb6eb17`）に固定してマージ。統合 Main は `3acb6b1f54540cd1635079b166ab9514f084e6c6`、候補2とツリー差分なし。
- 統合後スモークは終了コード0。`typecheck`、`verify:launcher`（529,606 bytes）、`build:web`、`build:sync`、`build-web --synthetic`、`npx vitest run --testTimeout=30000`（84ファイル・1,861件）、`node tools/test-web.mjs --task-218-layout`（2幅 PASS）。
- 本番配備は対象外。依頼者が別途ノート PC 経路で手配する。
