---
schema: 1
id: TASK-124
title: "繰り返し収支を停止に切り替えたら対象外の入力エラーを消す"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-124
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-124.md"]
verification: PENDING
runtime: PENDING_USER_TRIAL_LATER
ci: PENDING
next_action: "候補のVM試験と独立レビュー、統合後再試験"
shared:
---

# TASK-124｜収支の操作切替と入力エラー

- 独立レビュー要。繰り返し収支の操作切替と保存前エラーの整合、全差分・同一SHAの試験証拠を独立担当が照合、必須0。PCN-HN2402。基準Main 7eceb62f336f0571dc4cc6c8cd2bce16e6ac77e7。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合、READYなし。TASK-121のファイル選択、122の単発削除日、123の内訳確認額とは別。繰り返しの設定で不正な日を入力し、停止に切り替えたら対象外の入力エラーを消す。設定に戻した時の値と再検証、取消時の版、停止の適用範囲と収支を守る。共通直接適用 ab69cf3a010f2a056ea51a433b7cd4bd47618471 AGENTS.md・RULES.md。2026-12-14 13:03 JST 着手前OrcaでCodex週間使用89%、残11%（10%以上）。2026-12-14 00:35 ユーザー決定のLow試行、DEV-03のレビュー付き実装Mediumとの差異は実装Astra Lowのみ。担当セッション方式、初回1・自力修正1、以後DEV-03。巡回指示で起票・実装・独立レビュー起動（delegate_task、GPT-6.3 Astra／Medium・読み取り専用）・両枝pushとPR・合格時両Main統合を許可。担当専用 Development/work/Personal-Finance-Planner/TASK-124 のcheckoutとevidence、共用Windows VM同相対パスで合成試験。Webはループバックの合成サービス・隔離プロファイルでHTTP 200と貯金表の表示を確認。通常バッジ・本人試用はuser_trial、実環境の認証・配備・同期は対象外。統合後試験・証拠照合後に専用一時物を撤収。
- 基準に試験だけを加えたツリー 1df5714f9cc5574d44380d05493ad0c973e720e2 で再現。Windows VMのEdgeで合成の繰り返し収支を「この月以降」にし、毎月の日を空欄で保存確認。停止に切り替えると入力欄は隠れるが整数エラーが1件残った（期待0、test:web 終了1）。
- 初回候補は本票と同じコミット。操作の変更時だけ古い検証メッセージを消す。設定に戻すと空欄が保たれ、再確認時は再びエラーになること、停止確認の見送りで版不変、停止確定後の表と再読込を確認。共通の編集画面を使う月別解除と単発削除も影響範囲。VMで対象・回帰、merge_check、単一HTMLと合成Web、独立レビュー必須0、統合後再試験。
