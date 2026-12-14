---
schema: 1
id: TASK-124
title: "繰り返し収支を停止に切り替えたら対象外の入力エラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-124
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-124.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-124｜収支の操作切替と入力エラー

- 独立レビュー要。繰り返し収支の操作切替と保存前エラーの整合、全差分・同一SHAの試験証拠を独立担当が照合、必須0。PCN-HN2402。基準Main 7eceb62f336f0571dc4cc6c8cd2bce16e6ac77e7。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合、READYなし。TASK-121のファイル選択、122の単発削除日、123の内訳確認額とは別。繰り返しの設定で不正な日を入力し、停止に切り替えたら対象外の入力エラーを消す。設定に戻した時の値と再検証、取消時の版、停止の適用範囲と収支を守る。共通直接適用 ab69cf3a010f2a056ea51a433b7cd4bd47618471 AGENTS.md・RULES.md。2026-12-14 13:03 JST 着手前OrcaでCodex週間使用89%、残11%（10%以上）。2026-12-14 00:35 ユーザー決定のLow試行、DEV-03のレビュー付き実装Mediumとの差異は実装Astra Lowのみ。担当セッション方式、初回1・自力修正1、以後DEV-03。巡回指示で起票・実装・独立レビュー起動（delegate_task、GPT-6.3 Astra／Medium・読み取り専用）・両枝pushとPR・合格時両Main統合を許可。担当専用 Development/work/Personal-Finance-Planner/TASK-124 のcheckoutとevidence、共用Windows VM同相対パスで合成試験。Webはループバックの合成サービス・隔離プロファイルでHTTP 200と貯金表の表示を確認。通常バッジ・本人試用はuser_trial、実環境の認証・配備・同期は対象外。統合後試験・証拠照合後に専用一時物を撤収。
- 基準に試験だけを加えたツリー 1df5714f9cc5574d44380d05493ad0c973e720e2 で再現。Windows VMのEdgeで合成の繰り返し収支を「この月以降」にし、毎月の日を空欄で保存確認。停止に切り替えると入力欄は隠れるが整数エラーが1件残った（期待0、test:web 終了1）。
- 初回候補は本票と同じコミット。操作の変更時だけ古い検証メッセージを消す。設定に戻すと空欄が保たれ、再確認時は再びエラーになること、停止確認の見送りで版不変、停止確定後の表と再読込を確認。共通の編集画面を使う月別解除と単発削除も影響範囲。VMで対象・回帰、merge_check、単一HTMLと合成Web、独立レビュー必須0、統合後再試験。

## 本人承認による正式改訂（2026-12-14）

- 初回候補 a35f1b56e018086c16a0b18b06a82c6c6fde4de8 は旧エラー0件と確認ダイアログを検証後、Web試験が非表示の選択肢「停止」を参照して終了1。製品不合格には数えず保全。試験側の観測対象変更は単発是正の対象外との独立事前照合を受け、設計へ戻した。事前照合は正式DEV-04とは別。
- 2026-12-14 16:28 JSTごろ、TASK状態ボードで本人承認（同一スレッドの巡回継続指示で受領）。TASK-124の停止確認見送り後だけ、Web試験の検査対象を編集画面内の保存確認文に限定する。期待文字列「停止」、8秒の表示待ち、ダイアログの検査、後続検証、合否条件、製品は不変。ほかの確認は従来のまま。
- この改訂と同じコミットを現担当が親の直系後継として1件だけ作成。総候補1→2、残5。自力修正・支援未使用。担当、方式、適用版、既存証拠・許可を維持。再開時の共通最新読取も ab69cf3a010f2a056ea51a433b7cd4bd47618471 の AGENTS.md・RULES.md。継続指示により正式レビューは別担当の codex exec（GPT-6.3 Astra／Medium、読み取り専用、ephemeral）で全差分と同一SHAのVM試験証拠を照合する。

## 統合前の判定記録

- 判定候補 36bc85299ef4a0af7b464e7dd09e11c0178a3c65（直系後継、総2・残5）。Windows VMのWeb、貯金表63件、全体1042件、個別77／68／86／28件、型・lint・整形・単一HTML照合・ビルド・Edge単一HTML、git diff --check は終了0。正式独立DEV-04は指定の codex exec で終了0、必須0件・任意0件。初回候補の recovery.log 冒頭の 3965B805 は単一HTMLのSHA-256と照合済み。
- [PR #197](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/197) の[初回CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49253775489) はTASK記録の verification と ci に許容値外の PENDING を記載したため終了1。両欄を候補の判定結果と再実行待ちの状態に更新。製品・試験・固定条件は不変。記録コミットは候補と区別し、候補の証拠を付け替えない。

## 完了記録（2026-12-14）

- [PR #197](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/197) の統合対象 d1058360d36a7fa7f50341932a241fb9d4de1e16 と判定候補 36bc85299ef4a0af7b464e7dd09e11c0178a3c65 の差は本票の検証・CI記録のみ。候補履歴は2件、残5。記録更新後に[Governance CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49254102111) 成功29、スキップ1、失敗0。実際の枝先でVM試験を再実行し、別担当が読み取り専用の GPT-6.3 Astra／Medium で再照合。終了0、必須0件、任意0件。
- Main a5585795ac64a8db45d3e60d038f0de622a4746e に統合。枝先と統合後のツリー ff37004756b1b0aa45de0a880404e703eefe04ca が一致。統合後も同じWindows VMでWeb・対象63件・全体1042件・個別77／68／86／28件・型・lint・整形・単一HTML照合・ビルド・Edge単一HTML・git diff --check が終了0。停止時は旧エラー0件、確認を見送り設定へ戻すと入力を維持して再検証し、停止確定後の収支も確認。
- 再開から記録統合まで共通最新読取は上記適用版と同じ。VM転送資材と試験ログ19点をハッシュ照合し、専用資材12点を復旧可能に退避、ログ53点を保持。本人試用は後確認。
- 証跡SHA-256。approved.log 94D0C9625CC6C7B1D0AAD10D568531E9F41D18B0F2D6329E97AADF9EF570BF9A、approved-review.txt 02FA871AED2A558CE515519480660D423596447671A86659B6ED33171437E797、premerge.log 022C5CEFF514041F5523ED532BF2ADBCF50C7357EBC0BA10C83D2A58C89196A3、premerge-review.txt 30D50AFB162970C4781A2D57AD598D2AF2F63FC8DF1C24D0293FF30EFC47B527、post.log FDBF564184B5AF7747CBC5BA527AE4B0B02872E9F359C390DAC0806E64947B72。
