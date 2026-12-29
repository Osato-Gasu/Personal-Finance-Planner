---
schema: 1
id: TASK-217
title: "計算・計画6画面の固定サマリーをコンパクトにする"
kind: fix
status: IN_PROGRESS
mode: strict
risk: high
branch: work/TASK-217
verification: PENDING
runtime: PENDING
ci: 未実施（workflow_dispatch のみ）
shared: a95f6d44aceed52af127d53c4ecb3cdd4f691559
---

# TASK-217｜計算・計画6画面の固定サマリーをコンパクトにする

- 独立実装レビューは要。本番配備を含むため、試験済み候補の6画面の表示・操作と、確立済み経路での事前バックアップ・一回配備を確認する。
- Main 基準は `4aa26ace00fb33212567a0c321bc600933c22316`。TASK-216はDONE。TASK記録・リモート枝・PRを照合し、空いているTASK-217を採番。共通規定の読取・適用版は `Osato-Gasu/ai-dev-workflow@a95f6d44aceed52af127d53c4ecb3cdd4f691559` の `AGENTS.md`・`RULES.md`。担当セッション方式。
- 着手解釈。Web共通の固定カードだけを圧縮する。PCで3列・各カードはラベルと金額を左右一行、390pxで3列・上下二行と44px以上。既存の内訳ボタンを視覚で識別でき、ホバー・フォーカス中も全桁が読める。固定領域の境界を強め、他のレイアウト、金額や保存・計算を維持する。
- 合成データで給与・手取り・家計簿・NISA計画・返済計画・貯金表の2幅の変更前後と操作を測定し、Project必須検査で回帰を確認する。隔離したローカルHTTP入口を使い、本番への試験データ投入は行わない。
- 許可。依頼を受けた担当が実装、作業枝push・PR、Main統合・DONE記録、本番D1バックアップと確立済み経路での一回配備を行う。D1の書き込みは対象外。本人試用を待たず統合と本番配信確認まで進める依頼。
