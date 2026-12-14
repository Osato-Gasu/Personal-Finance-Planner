---
schema: 1
id: TASK-123
title: "繰り返し収支の内訳を追加・削除したら旧金額の確認文を消す"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-123
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-123.md"]
verification: PENDING
runtime: PENDING_USER_TRIAL_LATER
ci: PENDING
next_action: "候補のVM試験と独立レビュー、統合後再試験"
shared:
---

# TASK-123｜貯金表の内訳と確認金額

- 独立レビュー要。内訳合計と保存前表示、全差分・同一SHAの証拠を独立担当が照合、必須0。PCN-HN2402。基準Main a78b12f451e9fd1f346cd46beeed744ee09cf476。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合、READYなし。単発削除日や返済取込とは別の繰り返し収支の内訳行追加・削除で、保存を見送った金額が残らないことを確認する。確認取消時の版・再確認の金額・保存後の収支と既存の適用範囲を保つ。共通直接適用 ab69cf3a010f2a056ea51a433b7cd4bd47618471 AGENTS.md・RULES.md。2026-12-14 11:25 JST 着手前OrcaでCodex週間使用87%、残13%（10%以上）。2026-12-14 00:35 ユーザー決定のLow試行、DEV-03のレビュー付き実装Mediumとの差異は実装Astra Lowのみ。担当セッション方式、初回1・自力修正1、以後DEV-03。巡回指示で起票・実装・独立レビュー起動（delegate_task、GPT-6.3 Astra／Medium・読み取り専用）・両枝pushとPR・合格時両Main統合を許可。担当専用 Development/work/Personal-Finance-Planner/TASK-123 のcheckoutとevidence、共用Windows VM同相対パスで合成試験。Webはループバックの合成サービス・隔離プロファイルで貯金表のHTTP 200と画面を確認。通常バッジ・本人試用はuser_trial、実環境の認証・配備・同期は対象外。統合後試験・証拠照合後に専用一時物を撤収。
- 基準に試験だけを加えたツリー bf235038107737329883b4532926c6b4ca02da91 で再現。Windows VMのEdgeで20円と10円の内訳を入力し、30円の保存確認を見送り10円の行を削除。内訳合計は20円に変わったが、30円の確認文が1件残った（期待0、test:web 終了1）。
- 初回候補は本票と同じコミット。内訳の追加・削除ボタンでも通常入力時と同じ適用範囲の説明に戻す。削除後の再確認は20円、行を追加したら20円の確認文も消えること、確定前の版不変、再入力後の保存・再読込を確認。VMで対象・回帰、merge_check、Edge単一HTML・合成Web、独立レビュー必須0、統合後再試験。
