---
schema: 1
id: TASK-084
title: "給与の年額賞与を0円にしたときに賞与行を残さない"
kind: fix
status: DRAFT
mode: strict
risk: normal
owner:
branch: work/TASK-084
touches_paths: ["src/domain/payroll.ts","tests/take-home-rules.test.ts","Personal-Finance-Planner.html","docs/ai/tasks/TASK-084.md"]
verification: NOT_RUN
runtime: PENDING
ci: NOT_REQUESTED
next_action: "運航で着手 GO を確認"
shared:
---

# TASK-084｜給与の年額賞与を0円にしたときに賞与行を残さない

対象は Personal-Finance-Planner main `285f1f16d0a786be540bd7422aede38124a27a19`、共通規定の読取は ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a`（AGENTS.md／RULES.md）。合成データのみ。実装・統合・配備は本依頼の対象外。着手 GO と発注は運航側。変更箇所確認は15分目安、1回50分上限。

Gemini 指摘3。adaptAnnualBonuses :445–455 は単一行の支給額を0円に変える一方、確認済み複数行では空配列を返す。

正額の年額賞与を明示的に0円へ変更した場合は単一行も複数行も賞与なし（空配列）。複数支給の置換確認は維持する。正額に変更する単一行は既存 ID・日付・フラグを保持し、同額入力・旧保存の一括正規化は対象外。税・保険料の式も変更しない。

合成の対象単体で単一正額→0、複数正額→0（未確認拒否／確認済み空配列）、賞与なしの0、単一の正額・同額編集を対照。単体は Cloud 可、対象 UI は所定隔離 VM。独立実装レビュー要（保存する賞与行と置換確認）。

## 点検指摘1は起票しない
TASK-071／CALCULATIONS.md の決定どおり、同月複数の対象賞与は協会けんぽ自動計算で未計算・年額手入力案内になる（take-home-bonus-insurance.ts:177–189）。行別切捨ての額が返る現行の公開経路は確認できない。同月合算の自動対応は別仕様で、今回は TASK-071／077 の契約を変更しない。
