---
schema: 1
id: TASK-218
title: "全画面の単位付きフォームと手取り詳細設定の最適化"
kind: fix
status: IN_PROGRESS
mode: strict
risk: high
branch: work/TASK-218
verification: 未実施
runtime: 未実施
ci: 未実施（workflow_dispatch のみ）
shared: a95f6d44aceed52af127d53c4ecb3cdd4f691559
---

# TASK-218｜全画面の単位付きフォームと手取り詳細設定の最適化

- 仕様の正本は READY 固定の設計票 [`REQ-20261231-0044-PFP-01`](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/4c6ec304f695d1ee956c531453ac08131e1b2aeb/docs/ai/tasks/REQ-20261231-0044-PFP-01.md)（`4c6ec304f695d1ee956c531453ac08131e1b2aeb`）。転記仕様1〜7、裁定Q1〜Q6、R-48受入条件を変更せず適用する。
- 基準 Main は `1f04bc588af21e53fb7ed0ff3860d98c314c5109`。TASK記録・リモート枝・PRを照合し、空いている TASK-218 を採番。
- 共通規定の読取・適用版は `Osato-Gasu/ai-dev-workflow@a95f6d44aceed52af127d53c4ecb3cdd4f691559` の `AGENTS.md`・`RULES.md`。指揮実装方式（依頼で明示）。取りまとめ、実装（GPT-6.2 Sol／Medium）、独立実装レビュー（GPT-6.3 Astra／Low、別セッション）を分ける。レビューの負荷 Low は依頼の指定。
- 独立実装レビューは要。入力枠の共通化が全画面に及び、保存値の意味・既存の計算と下流の回帰を確認するため。修正の往復は最大1回で、同じ実装役が行う。残る場合は止めて依頼者へ報告する。
- 正確さの水準は、合成データの PC 1440×900 と 390×844 で R-48 の全観点を測定し、確定済みモックと画面を見比べて判定すること。
- 維持する動作。税・社会保険の計算本体、入口・認証、保存形式、TASK-215〜217 の画面と内訳操作。
- 許可。実装、作業枝への push と PR、Main 統合、統合後スモーク、DONE 記録。本番配備と本番D1の操作は対象外。
- 着手解釈。単位と数値を共通の入力枠で分け、固定サマリー・手取り詳細・家計簿の余りを設計票に揃える。保存値・認証・税と保険料の計算本体を保ち、合成データの二幅で表示と操作、既存試験で保存と下流の回帰を確認する。
