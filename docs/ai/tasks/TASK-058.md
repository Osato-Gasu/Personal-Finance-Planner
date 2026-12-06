---
schema: 1
id: TASK-058
title: "資産管理｜公開アダプターの端末固有参照を整理"
kind: chore
status: READY
mode: standard
risk: normal
owner:
branch: work/TASK-058
touches_paths: ["docs/ai/PROJECT_ADAPTER.psd1", "docs/ai/tasks/TASK-058.md"]
verification: NOT_RUN
runtime: NOT_REQUIRED
ci: NOT_REQUESTED
next_action: "運航側で本人の明示GOを確認し、既存の互換契約と対象項目の利用状況を照合する"
shared:
---

# TASK-058｜資産管理｜公開アダプターの端末固有参照を整理

観測日: 2026-12-06 JST。[確認した正本](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/04f96ac5e5325246077d6a66e1d8db8313ebdd84/docs/ai/tasks/TASK-022.md)。共通の最新読取版は `23e4fbfee388b6bc81ba3e2a8f48cf010f65a5db`（AGENTS.md と RULES.md）。既存TASKの固定適用版を切り替えない。

## 優先度・範囲・合格条件

現行BACKLOGに未TASK化の製品機能候補なし。054〜057を対象外。TASK-022で見送った端末固有の絶対参照1件のみ、保守候補。P2、進行中の製品作業の後。

現行ツリーの公開PROJECT_ADAPTER.psd1の対象項目だけを検討。固定済みの外部利用者・旧Sharedの契約を照合し、未使用を証明できるか互換な明示入力を用意できる場合のみ扱う。不明な場合は変更せず根拠を記録。移行先の推測や他クローン自動選択なし。正常な明示checkout、2クローンの競合、未指定・不存在で書き込みなし、固定TASKの再入場を確認。製品、保存、HTML、起動挙動、ガバナンスCI、Git履歴は変更対象外。Cloudで静的確認、挙動を変える場合は既存のマシンと互換契約を追加審査。端末固有値は記録しない。

## 設計レビュー

T3外の読み取り専用 GPT-6.2 Astra／Medium と Claude Opus 5.5／Medium（利用許可済み・アカウント区分未確認）で同じ設計を独立に確認。R2は両者PASS。製品試験・実装開始の許可ではない。

先行TASKを妨げない保守。外部消費元を旧固定TASK、運航台帳、既存ツールで照合する。未証明なら無変更の結果を返す。

実装依頼の送出・本人の明示GOの確認・進捗は運航側。製品の候補push、Main統合、実データ操作、公開を今回の設計記録は許可しない。
