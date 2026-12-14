---
schema: 1
id: TASK-128
title: "貯金表で取込条件を訂正したら前の入力エラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-128
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-128.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-128｜取込条件の訂正と入力エラー

- 独立レビュー要。本人指定と回帰防止のため、別担当が全差分と同一候補SHAのWindows VM原票を確認し、必須指摘0件とする。基準Main 94de5b9dd2df1e90bcd9e96b486ef3c9f9a91064。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合済み。READYなし。TASK-119は保存確認を見送った後の影響文、TASK-124〜127は繰り返し収支や開始残高が対象。本件は取込条件の検証に失敗した後のエラー表示に限る。
- 共通直接適用・着手時および修正前試験時の最新読取版 ab69cf3a010f2a056ea51a433b7cd4bd47618471 の AGENTS.md・RULES.md。進行役が2026-12-15 01:51:59 JSTにOrca週間残87%を確認。本人許可の担当セッション方式でGPT-6.3 Astra／Mediumが実装・試験を担当。初回1・自力修正1、以後DEV-03。進行役が独立レビュー手配・作業枝push・両PR・Main統合を担当。
- 貯金表に返済予定を反映するとき、基準月より前の適用月と小数の計上日を拒否し、それぞれ訂正後に前のエラーが消えること。再確認と見送りで保存版を変えず、現在の条件で保存できること。検証条件・金額計算・保存形式を維持する。
- 登録ノートPCの専用checkout・evidenceと共用Windows VMの専用領域で合成データのみ使用。ループバックWebのHTTP 200と試験認証後の貯金表、対象・全体・個別、merge_check、ビルド、Edge単一HTML、統合後再試験を確認する。通常バッジ同期・本人試用は後確認。統合後確認と証拠保全後に専用一時物を撤収する。
- 基準に回帰検査だけを加えたツリー 9b09b4c84c90cfb72719ada5aab324944ae0c6b9 のVMで、適用月を2023年11月から2024年1月に訂正しても基準月エラーが1件残った（期待0、test:web 終了1）。
- 初回候補は本票と同じコミット。実装担当が適用月・計上日の入力時に前回の確認文とエラーを消し、保存確認で再検証する。VM試験後に進行役が独立レビューへ渡す。残り6枠。

- 候補 8800517c24a0f403377d463d9c9d740d64d43ff2（1件、残6）。Windows VMでWeb 3形態、対象63件、全体1042件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・整形・launcher・ビルド・Edge単一HTML 6経路、差分検査が終了0。SSH復旧後に原票とアーカイブ16点を照合。
- 正式DEV-04は本人指定の codex exec -m gpt-6.3-astra、Medium、read-only、--ephemeral で終了0。必須0件・任意0件。レビュー時の共通版は適用版と同じ。
- [PR #205](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/205) の枝先 ebb11f5165196e772634faf5c553c8cd9684bab2 は判定記録だけの更新。[Governance CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49362242218) 成功。VM全13工程を再実行し終了0。同じ指定の独立DEV-04再確認は終了0、必須0件・任意0件。
- Main f5a84f960a1f553cb1db7d993c19aa45ea6e5e20 は枝先と同一ツリー。統合後もWindows VMでWeb・対象63件・全体1042件・個別77／68／86／28件・型・lint・整形・launcher・ビルド・Edge単一HTML 6経路の全13工程が終了0。共通最新読取は統合・再試験・完了記録とも適用版と同一。
- 完了済みTASK-126・127の依存資材のみホストへの退避と二重照合後にVMから撤収。空き197656576→649138176バイト。SSH接続回復後に統合前後の原票26点とアーカイブ2点のSHA-256を照合。専用領域はログ40点を含め復旧可能に退避。統合後アーカイブSHA-256 8DD8F4876DB341E0B644E9072C4938A732E1D0A7E86913B07FE2E8EABA9D3D35。通常バッジと本人試用は後確認。
