---
schema: 1
id: TASK-083
title: "訂正確定後に月末実績の新しい有効版を表示する"
kind: fix
status: DONE
mode: strict
risk: normal
owner:
branch: work/TASK-083
touches_paths: ["src/modules/month-end/month-end-view.ts","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-083.md"]
verification: PASS
runtime: PASS
ci: FAIL
next_action: "後確認 TODO：開発PCの Main 版バッジ"
shared:
---

# TASK-083｜訂正確定後に月末実績の新しい有効版を表示する

対象は Personal-Finance-Planner main `285f1f16d0a786be540bd7422aede38124a27a19`、共通規定の読取は ai-dev-workflow `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a`（AGENTS.md／RULES.md）。合成データのみ。実装・統合・配備は本依頼の対象外。着手 GO と発注は運航側。変更箇所確認は15分目安、1回50分上限。

Gemini 指摘2。履歴の selectedRevision が再描画で優先される（:136–150）一方、確定保存には成功後の切替がない（:318–358）。TASK-082 は履歴閲覧中の下書き保持と訂正の親版を確認したもので、成功後の表示は対象外。

旧版を開いたまま訂正を確定し、永続化に成功したときだけ、その月の履歴選択と明細に新しい有効版を表示する。確定失敗や下書き保存では履歴閲覧の選択を維持し、処理中に別月を開いたときはその画面を奪わない。編集中の値の保持、親版、保存・排他の契約は変更しない。

Windows の所定隔離 VM、Edge の file:// と合成データで Rev2 有効・Rev1 閲覧からの訂正成功、失敗、下書き保存を対象回帰で確認。成功時は Rev3 の表示と親 Rev2、閲覧操作による追加書込みなしを照合。独立実装レビュー要（確定後表示と永続化の境界）。

## 実装の着手（2026-12-12）

- 基準 Main は `285f1f16d0a786be540bd7422aede38124a27a19`。起票 `3d91f724e73f83cab16b7fd4b4a38a8bdc5236aa` の本 TASK 記録を取り込み、起票の親と基準 Main が同一であることを照合した。Astra／Medium の独立設計レビューは必須指摘0件（着手依頼の記載）。共通規定の適用版と着手時の最新読取版はともに `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の `AGENTS.md`・`RULES.md`。
- 訂正版が台帳に確定したとき、その月の表示を確定した版へ合わせる。失敗と下書き保存では閲覧中の版を保ち、保存中に別の月を選んだ場合もその月の表示を保つ。合成データで選択・明細・親版・書込みを確認する。
- 担当セッション方式。ノートPCの登録作業ルート内の専用 checkout・tmp・evidence を使う。Codex GPT-6.2 Sol／High が実装・試験・統合を受け持ち、確定と保存の境界を試験済み候補に対する独立実装レビューで確認する。レビューは担当が CLI から GPT-6.2 Astra／Medium を読み取り専用かつ `--ephemeral` で起動する。
- 2026-12-12 の判断委任により実装・試験・レビューの起動を行い、機械門に合格した場合は担当が作業枝への push、PR 作成、Main 統合、統合後確認、DONE 記録の PR 統合を行う。Windows 隔離 VM とノートPCでは、開発版・リモート取得の最新版・統合後の Main 版を対象に、専用バッジと新規 Edge プロファイルで確認する。開発PCの Main 版バッジ確認は後確認 TODO。実データは使用しない。専用試験資源は証拠保全と統合後確認の後に撤収する。

## 候補と検証（2026-12-12）

- 初回候補 `d05fee5bd2c39b3e4194f1dac80c024434be1ea7` は試験コードの lint でブラウザーの Event の参照に指摘。後続候補 `3a052983294e1e545797241d38cd99b7791e1fc2`（tree `a7c002338fc4c742ed541d33ff6892931cbc4e66`）はその参照だけを修正。配布 HTML の SHA-256 は `dc1e2ed426c26cb283ea4427d3841d2f122fcbde85e4e2747abf943b4e4a74e3`。
- npm test -- tests/month-end.test.ts tests/month-end-http-load.test.ts tests/portable-storage.test.ts は23件、npm test は42ファイル881件。ともに終了0。npm run typecheck、npm run lint、npm run format:check、npm run verify:launcher、git diff --check origin/main HEAD も終了0。npm run test:rules は73件、test:nisa は68件、test:ideco は86件、test:overview は28件、すべて終了0。lint・書式はバッジ補助の一時ファイルが片付いた後に再実行した結果。
- Windows 隔離 VM（WINGUEST、QEMU＋WHPX）の Edge 158.0.4370.61、file:// で npm run test:portable が終了0。対象の4件は、下書き保存時の Rev1 維持、確定失敗時の Rev1 と編集値の維持、確定成功時の Rev3 選択・明細と親 Rev2、確定中に開いた別月の画面維持。履歴閲覧による台帳書込みは0件。基準 Main の配布 HTML を使った対照では、成功後の履歴選択が Rev1 に留まり終了1。
- 独立実装レビューは試験済み候補 `3a052983294e1e545797241d38cd99b7791e1fc2` に対して codex exec -m gpt-6.2-astra -c model_reasoning_effort=medium -s read-only --ephemeral を担当が直接起動。終了0、APPROVED、必須指摘0件。
- 開発版およびリモートから取得した最新版は、Windows 隔離 VM とノートPC（PCN-HN2402）の TASK 専用バッジから起動した。配布 HTML の SHA-256、file:// の実行位置、台帳が未作成の新規 Edge プロファイルを照合し、合成データの回帰4件に両端末でそれぞれ合格（終了0）。最新版の VM は SSH が切断されたため一度保留し、継続時に WINGUEST の接続回復を確認して同一候補の試験を完了した。

## Main 統合と統合後確認（2026-12-12）

- 製品 PR #110（https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/110）を検証済み head `3a052983294e1e545797241d38cd99b7791e1fc2` に固定して統合。統合 SHA `62eb32b4235afdc814d4e032f3c7b92fc90a0075` の第1親は基準 Main、第2親は同 head。統合の tree は試験とレビューを通過した候補と一致した。
- Governance CI は候補（https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/48906123841）と基準 Main（https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/48906128188）とも PowerShell 7 の前付け検査で失敗。再取得した診断は双方98件で完全一致し、新規診断0件。2026-12-12 の継続指示に基づき既存問題として記録し、統合は対象試験・独立レビュー・隔離バッジの合格に基づいて実施した。
- 統合 SHA の配布 HTML をリモート Main から新たに取得し、ノートPCと Windows 隔離 VM の TASK 専用 Main 版バッジから起動して、画面・配布 HTML の SHA-256・新規 Edge プロファイルを照合した。両端末で合成データの回帰4件が合格（終了0）。実データは使用していない。
- 適用版と、再開・正式試験・レビュー・製品統合・完了記録統合での最新読取版は、共通 `6adc0e5e1c49d0418e3a06f7a35a48c8c41ce98a` の AGENTS.md・RULES.md。
- **後確認 TODO**。開発PC DESKTOP-R3V088N は T3 到達不能。開発PCの Main 版バッジによる起動・画面・保存先・代表操作は未実施。
