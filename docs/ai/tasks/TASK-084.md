---
schema: 1
id: TASK-084
title: "給与の年額賞与を0円にしたときに賞与行を残さない"
kind: fix
status: DONE
mode: strict
risk: normal
owner:
branch: work/TASK-084
touches_paths: ["src/domain/payroll.ts","tests/take-home-rules.test.ts","Personal-Finance-Planner.html","docs/ai/tasks/TASK-084.md"]
verification: PASS
runtime: PASS
ci: PENDING_REMOTE_CI
next_action: "開発PCの Main 版バッジ後確認と Governance CI の決着確認（運航）"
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

## 候補の試験と独立実装レビュー（2026-12-12）

- 候補 `bee4ab8ca37d30067482263b3b61a79176a33cc0`（tree `c509e8289ec155e857451f7ec69271764eed3173`）は基準 Main からの実装候補。配布 HTML の SHA-256 は `d410e08dc9fe692dcc8635f6784588a36017bdf16f7a36139028b76b5d00f6f9`。候補の製品修正枠の消費なし。
- `npm test -- tests/take-home-rules.test.ts` は77件合格（終了0）。修正前の対照は76件合格・1件失敗（終了1）で、単一の正額賞与を0円に変更したケースに保存行が残った。候補の `npm test -- tests/task-017.test.ts tests/task-071-bonus-insurance.test.ts` は2ファイル35件合格（終了0）、`npm test` は42ファイル885件合格（終了0）。
- `npm run typecheck`、`npm run lint`、`npm run format:check`、`npm run verify:launcher`、`git diff --check 431a584d8871f71f3d99dbec55e322ba210c8b10 HEAD` はすべて終了0。
- 試験済み候補に対し、担当セッションが `codex exec -m gpt-6.2-astra -c model_reasoning_effort=medium -s read-only --ephemeral` で独立実装レビューを実行。終了0、APPROVED、必須指摘0件。保存行、置換確認、同額編集および単一支給の正額編集を照合した。
- 開発版とリモートから取得した最新版を、ノートPC（PCN-HN2402）と Windows 隔離 VM（WINGUEST、QEMU＋WHPX）の TASK 専用バッジから起動。Edge 158.0.4370.61 の起動プロセス、読み込んだ file:// の HTML と SHA-256、各段階の新規 `edge-synthetic` 保存プロファイルと台帳未作成を照合した。単一支給の0円更新と再読込、複数支給の置換取消と保存世代・明細の維持、置換承認後の保存・表示の賞与行0件の3件が両端末で各段階合格（終了0）。

## Main 統合と統合後確認（2026-12-12）

- [製品 PR #112](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/112) を検証済み head に固定して統合。統合 SHA は `49f6ab92b261bb2cc85f438b76a8cbfd2fbe9f16`。第1親は基準 Main、第2親は試験済み候補で、統合 tree は候補と一致した。
- 統合 SHA をリモート Main から新たに取得して、Windows 隔離 VM とノートPCの TASK 専用 Main 版バッジから起動。上記の配布 HTML の SHA-256・画面・新規の合成保存領域を照合し、同じ代表操作3件が各端末で合格（終了0）。統合 SHA の `npm test -- tests/take-home-rules.test.ts` も77件合格（終了0）。
- 共通規定の適用版と正式試験・レビュー・統合の読取版は `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。
- ローカルのガバナンス事前診断は基準と候補とも既存の前付け診断98件で終了1、差分0件。正式 Governance CI は DONE 記録統合後に製品候補 SHA を指定して起動し、決着確認は運航側で行う。
- **後確認 TODO**。開発PC（DESKTOP-R3V088N）は T3 到達不能。Main 版バッジの起動、対象版・画面・保存先・代表操作の確認は運航側で別途実施する。
