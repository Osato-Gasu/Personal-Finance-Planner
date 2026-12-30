---
schema: 1
id: TASK-219
title: "全画面のフォーカス枠最適化と？ヘルプのインライン展開化（REQ-0356 分割A）"
kind: fix
status: IN_PROGRESS
mode: strict
risk: medium
branch: work/TASK-219
verification: PENDING
runtime: PENDING
ci: 未実施（workflow_dispatch のみ。必須検査は隔離チェックアウトで実施）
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

- 実装担当の照合。共通リモート main の `a95f6d44aceed52af127d53c4ecb3cdd4f691559` にある `AGENTS.md`・`RULES.md` を読み、記録済み適用版と一致。入力は操作方法によらず入力位置を示し、ボタン等はキーボード操作のときだけリングを示す。給与・家計簿の通常ヘルプは説明を下に展開し、手取りの説明ダイアログと既存の計算・保存の経路を保つ。PC・390px の合成データ試験で操作と矩形を確認する。

## 候補と差し戻し

（実装着手前）
