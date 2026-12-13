---
schema: 1
id: TASK-117
title: "貯金表の取込元を照合できないときに差分ありと誤表示しない"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-117
touches_paths: ["src/domain/savings-import.ts","src/app/web/savings-view.ts","tests/savings-import.test.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-117.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "合成データで比較元の有無と採用値の保持を検証"
shared:
---

# TASK-117｜取込元を照合できない場合の貯金表の表示

- 独立レビュー必須。採用済み金額の表示判断に関わるため、試験済み候補全差分と試験証拠、取込・計算・保存の不変性を GPT-6.3 Astra／Medium、読み取り専用・一時実行で確認する。
- 基準Main a2fe36b35a21cd30dde85041d481cf91db46f6b0。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。READY・ACTIVEなし。既存113の完了記録に残った任意指摘を実コードで再現し、独立した不具合として扱う。共通直接適用・読取 ai-dev-workflow 695ca726d07518c27cb5a9759599df3df69d489a の AGENTS.md・RULES.md。
- 返済を採用した後に比較用ファイルだけ解除した場合と、採用した給与案が参照できず別案だけ存在する場合に差分を断定しない。比較できない状態、一致、実際の変更を区別する。採用元・期間・金額・表・手動編集・保存形式・既存計算は変更しない。
- 受入条件は基準版の誤表示を合成画面で再現後、同じ操作で照合不可を案内、採用済みの表を維持、再読込と別プロファイルでも一致。比較用データを戻せば一致・変更を従来どおり判定。対象・全体・個別・merge_check、独立レビュー必須0、必須CI合格、統合後確認。実機・通常バッジ・本人試用はuser_trial。
- 担当セッション方式、初回1・自力修正1・以降DEV-03。運航指示で起票、実装、独立レビュー起動、作業枝・記録枝のpushとPR、合格時の両Main統合。ノートPCの登録領域で専用作業木と証拠を分離。Linux VMで合成試験、Windows固有の試験は必須CI。証拠保全後に専用資材を撤収。
- 修正前の基準版に回帰試験と本票のみ追加（ツリー 736ac5cc39747e8cc39c430cc5e85350b181b19d）。Linux VMで合成返済7円を採用後、比較用8円を解除しても「差分あり・未反映（参照元なし）」と表示、画面試験終了1。単体2件も true を返して終了1。比較可能な取込元は予算・給与では種類とID、返済では選択中の比較用ファイルで判定する。
