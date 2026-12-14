---
schema: 1
id: TASK-123
title: "繰り返し収支の内訳を追加・削除したら旧金額の確認文を消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-123
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-123.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-123｜貯金表の内訳と確認金額

- 独立レビュー要。内訳合計と保存前表示、全差分・同一SHAの証拠を独立担当が照合、必須0。PCN-HN2402。基準Main a78b12f451e9fd1f346cd46beeed744ee09cf476。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合、READYなし。単発削除日や返済取込とは別の繰り返し収支の内訳行追加・削除で、保存を見送った金額が残らないことを確認する。確認取消時の版・再確認の金額・保存後の収支と既存の適用範囲を保つ。共通直接適用 ab69cf3a010f2a056ea51a433b7cd4bd47618471 AGENTS.md・RULES.md。2026-12-14 11:25 JST 着手前OrcaでCodex週間使用87%、残13%（10%以上）。2026-12-14 00:35 ユーザー決定のLow試行、DEV-03のレビュー付き実装Mediumとの差異は実装Astra Lowのみ。担当セッション方式、初回1・自力修正1、以後DEV-03。巡回指示で起票・実装・独立レビュー起動（delegate_task、GPT-6.3 Astra／Medium・読み取り専用）・両枝pushとPR・合格時両Main統合を許可。担当専用 Development/work/Personal-Finance-Planner/TASK-123 のcheckoutとevidence、共用Windows VM同相対パスで合成試験。Webはループバックの合成サービス・隔離プロファイルで貯金表のHTTP 200と画面を確認。通常バッジ・本人試用はuser_trial、実環境の認証・配備・同期は対象外。統合後試験・証拠照合後に専用一時物を撤収。
- 基準に試験だけを加えたツリー bf235038107737329883b4532926c6b4ca02da91 で再現。Windows VMのEdgeで20円と10円の内訳を入力し、30円の保存確認を見送り10円の行を削除。内訳合計は20円に変わったが、30円の確認文が1件残った（期待0、test:web 終了1）。
- 初回候補は本票と同じコミット。内訳の追加・削除ボタンでも通常入力時と同じ適用範囲の説明に戻す。削除後の再確認は20円、行を追加したら20円の確認文も消えること、確定前の版不変、再入力後の保存・再読込を確認。VMで対象・回帰、merge_check、Edge単一HTML・合成Web、独立レビュー必須0、統合後再試験。

## 完了記録（2026-12-14）

- 初回候補 06b48f8f2b51de101b79daa17c984d23933c7f6e を [PR #195](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/195) で Main a5fdb8a4072ebbca9bc872528e0e3c18bfec5a5b に統合。ツリー 3f8dcee2bd72b5d4015561cb90c8ae47231897b5 一致。自力修正なし。試験・レビュー・統合前の共通最新読取版は上記適用版と同じ。
- VMで完了済みTASK-122の退避資材7046ファイルをホストへ移し、全ハッシュ一致。空き303685632→548843520バイト。候補の単一HTML初回は「運航側の切替記録」表示待ちが30秒超過し終了1。基準と単一HTML・試験コードは同一。既存試験の依存資材10410ファイルも退避・照合し、空き199876608→535752704バイト。同一候補のWebと単一HTMLを再試験し終了0。容量との因果は未確定。
- delegate_taskで独立したGPT-6.3 Astra／Mediumが読み取り専用で全3ファイルの差分と候補SHAの証拠、初回失敗と再試験を照合。書込みなし、必須0件、任意0件。
- 統合後の単一HTML初回はEdge終了0だが、プロセス一覧取得に失敗して正常終了を確認できず試験終了1。他接続の終了とVM内の一覧取得成功を確認し、同一統合SHAでWeb・単一HTMLを再試験して終了0。いずれも試験除外・待ち時間変更・VM再起動なし。
- 候補と統合後ともWindows VMで転送ハッシュを照合。対象63件、全体1042件、個別77／68／86／28件、型・lint・整形・単一HTML照合、ビルド、git diff --check 合格。合成Webの入口はリダイレクトなしのHTTP 200。貯金表で30円の確認を見送り、10円の行を消すと旧確認は0件、再確認は20円。行追加後も旧確認0件、保存前の版不変、再入力後の保存と再読込を確認。GitHub Actionsは未依頼。VM専用資材9点を復旧可能に退避しログ16点保持。
- 証拠SHA-256。red.log 7E696AF68E40E7EC7C8F5815AB4B83BA9B7C4274FD54F5EAE4A65E87F924138C、green.log 99FEE3FCD990665B64E5997F7C62475376C0115C14BE4ED14B69EF6FFEB24D01、recovery.log 84481FD584C968734E736F3880CF25964D9F13E36337A3247B3EA539B6236AC3、review.txt 702A913ECAB019E6E8DE9EDC011472DC9AD2A37DCDADC7394549EF63DC99D159、post.log 8407EB252C4E3EE5A3E82D8FA855680950C2028F5BBBCF1DA7DED4C76771918C、post-recovery.log 6C60E7216262F4C78CE52E9732DD87D835425C5E42B68C7D53BB23BE7E67F0C7。
