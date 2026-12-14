---
schema: 1
id: TASK-125
title: "繰り返し収支の金額入力方式を変えたら対象外の入力エラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-125
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-125.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-125｜貯金表の金額入力方式と入力エラー

- 独立レビュー要。本人指定と保存前表示の回帰防止のため、別担当が全差分と候補と同じSHAのWindows VM原票を照合し、必須指摘0件を確認する。基準Main 30ed98151f0cf4bd793e33049c494af151379a40。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合済み。READYなし。TASK-123の内訳行追加・削除の確認額、TASK-124の設定・停止切替のエラーとは別の方式変更。
- 共通直接適用 ab69cf3a010f2a056ea51a433b7cd4bd47618471 の AGENTS.md・RULES.md。着手時と試験前に同一版を照合。Orca週間残0%（2026-12-14 19:33:54 JST、進行役照合）につき従来のGPT-6.2 Sol／Medium。担当セッション方式、初回1・自力修正1、以後DEV-03。本人許可により実装担当が候補固定・VM試験、進行役が独立レビュー手配・作業枝push・両PR・Main統合を担当する。
- 実装前のWindows VM再現。基準に試験だけを足したツリー 80310eb7b153ff5af21d6bd496bc01f420d4d921 で、直接入力に小数の円を入力し確認すると整数エラーが出る。内訳に切り替えて直接入力欄が隠れても旧エラーが1件残った（期待0、test:web 終了1）。
- 金額入力方式の切替で、切替前の入力エラーを消す。直接入力と内訳の両方向で値を維持し、無効な値へ戻して再確認すると検証エラーを再表示する。切替・確定見送り時は版が変わらず、有効額を保存・再読込すると従来どおり収支に反映されることを確認する。
- 専用チェックアウトと証拠領域、Windows VMで合成データのみを使う。ループバックのWebスモークでHTTP 200と認証済み貯金表を確認する。対象・全体試験、merge_check、単一HTMLと合成Web、独立レビュー必須0、統合後再試験を行う。通常のバッジと本人試用は後確認。統合後の証拠保全を確認して専用一時物を撤収する。

- 候補 5b3414163f29112e83dbcbac5c6617863f9da05b（1件、残6）。Windows VMでWeb 3形態、対象63件、全体1042件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・整形・launcher・ビルド・Edge単一HTML 6経路、差分検査が終了0。回収時のSSH切断後に原票を照合済み。
- 正式DEV-04は別担当のGPT-6.3 Astra／Medium、読み取り専用。全差分・原票14点とアーカイブ2点を照合し、必須0件・任意0件、重大リスクなし。レビュー前の最新共通版は適用版と同じ。進行役が判定記録のみ追記。
- [PR #199](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/199) の枝先 cafa21eb044d10a9436beba0af6857a23425d27d は判定記録だけの更新。[Governance CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49271587844) 成功。Windows VM全13工程を再実行し終了0。読み取り専用の別担当 GPT-6.3 Astra／Medium が記録差分・全488ファイルと試験原票・CIを再照合し、必須0件・任意0件。
- Main da1c63d377e5b97f6e9a1b7fb2ba11a481636465 は枝先と同一ツリー。統合後もWindows VMでWeb・対象63件・全体1042件・個別77／68／86／28件・型・lint・整形・launcher・ビルド・Edge単一HTML 6経路と差分検査が終了0。共通最新読取は統合・再試験・完了記録とも適用版と同一。
- SSH切断後に排他と接続回復を確認。統合前後の原票26点とアーカイブ2点のSHA-256を照合し、VM専用領域はログ40点を含め復旧可能に退避。統合後アーカイブSHA-256 153B246037E48E023E219185A975C4954C842DBD6018CBE909516CE064D5CBDC。通常バッジと本人試用は後確認。
