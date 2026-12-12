---
schema: 1
id: TASK-084
title: "給与の年額賞与を0円にしたときに賞与行を残さない"
kind: fix
status: ACTIVE
mode: strict
risk: normal
owner:
branch: work/TASK-084
touches_paths: ["src/domain/payroll.ts","tests/take-home-rules.test.ts","Personal-Finance-Planner.html","docs/ai/tasks/TASK-084.md"]
verification: NOT_RUN
runtime: PENDING
ci: NOT_REQUESTED
next_action: "候補の試験・独立レビュー・バッジ確認"
shared:
---

# TASK-084｜給与の年額賞与を0円にしたときに賞与行を残さない

対象は Personal-Finance-Planner main `285f1f16d0a786be540bd7422aede38124a27a19`、共通規定の読取は ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a`（AGENTS.md／RULES.md）。合成データのみ。実装・統合・配備は本依頼の対象外。着手 GO と発注は運航側。変更箇所確認は15分目安、1回50分上限。

Gemini 指摘3。adaptAnnualBonuses :445–455 は単一行の支給額を0円に変える一方、確認済み複数行では空配列を返す。

正額の年額賞与を明示的に0円へ変更した場合は単一行も複数行も賞与なし（空配列）。複数支給の置換確認は維持する。正額に変更する単一行は既存 ID・日付・フラグを保持し、同額入力・旧保存の一括正規化は対象外。税・保険料の式も変更しない。

合成の対象単体で単一正額→0、複数正額→0（未確認拒否／確認済み空配列）、賞与なしの0、単一の正額・同額編集を対照。単体は Cloud 可、対象 UI は所定隔離 VM。独立実装レビュー要（保存する賞与行と置換確認）。

## 点検指摘1は起票しない
TASK-071／CALCULATIONS.md の決定どおり、同月複数の対象賞与は協会けんぽ自動計算で未計算・年額手入力案内になる（take-home-bonus-insurance.ts:177–189）。行別切捨ての額が返る現行の公開経路は確認できない。同月合算の自動対応は別仕様で、今回は TASK-071／077 の契約を変更しない。

## 実装の着手（2026-12-12）

- 起票 `3d91f724e73f83cab16b7fd4b4a38a8bdc5236aa` の固定記録を採用。起票の親は設計時 Main `285f1f16d0a786be540bd7422aede38124a27a19`。着手時 Main `431a584d8871f71f3d99dbec55e322ba210c8b10` まで対象コードと試験に差分がないことを確認し、この Main を作業枝の基準とした。独立設計レビュー Astra／Medium の必須指摘は0件（着手依頼）。適用版と着手時の最新読取版はともに共通 `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。
- 正額から0円へ変えた場合の支給行を空にする。複数行の確認を先に適用し、単一行の正額編集では金額以外を保つ。同額入力時の既存行の保持も比較する。合成データで保存結果を照合する。
- 担当セッション方式。ノートPCの登録作業ルート内の専用 checkout・一時領域・証拠領域を使用。実装と試験を担当し、保存する賞与行と複数行の置換確認について試験済み候補を独立レビューに出す。担当が `codex exec -m gpt-6.2-astra -c model_reasoning_effort=medium -s read-only --ephemeral` で起動する。
- 2026-12-12 の判断委任に基づき、実装・試験・レビューを実施し、機械門の合格後はノートPCの担当セッションが push、PR 作成、Main 統合、統合後確認、DONE 記録の PR 統合を行う。バッジ確認は Windows 隔離 VM とノートPCの専用入口から実行し、合成データ専用の Edge 保存領域を使う。開発PCの Main 版バッジは後確認 TODO。CI の決着確認は運航側が担当する。
