---
schema: 1
id: TASK-119
title: "貯金表の取込条件を変更したら変更前の確認内容を消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-119
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-119.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-119｜貯金表の取込条件と確認表示

- 独立レビュー必須。保存確認の表示と採用条件の整合を影響範囲として候補全差分と証拠を確認する。
- 基準Main 37849ecc74b9ba4b7de7250caa18996aaf35890e、入口・PROJECT・BACKLOG・TASK・枝・PR照合、READY・ACTIVE・重複なし。共通直接適用 695ca726d07518c27cb5a9759599df3df69d489a の AGENTS.md・RULES.md。2026-12-14 00:35 ユーザー決定 Low試行（発注側05:07 JST確認、週間残26%）。DEV-03のレビュー付き実装Medium指定との差異は実装Astra Lowのみ。独立レビューはAstra Medium、読み取り専用・一時実行。
- 担当セッション方式。初回1、自力修正1、以後DEV-03。起票・実装・レビュー起動・作業枝と記録枝のpush・PR、合格時の両Main統合を運航指示で実施。ノートPC登録領域の専用作業木と証拠、共用Windows VMの専用領域を使用。実データ・配備は対象外。
- 取込確認を見送った後に計上日・適用月を変更したら、古い影響表示を消す。再確認と保存には現在の条件を使い、取消・金額計算・保存形式・既存の月別設定を保つ。合成画面で修正前再現、修正後は両入力の変更・未保存・再確認・保存を確認。対象・全体・個別・ビルド・Web・必須CI、独立レビュー必須0、統合後再試験。通常バッジ・本人試用はuser_trial。
- 初回候補は本票と同じコミット。VM競合のため修正前ツリー cae273ff383ff8af48e8ceca488d5550405773a2（基準版に試験と本票を追加）を保全し、実装を先行。取込画面だけで入力変更時に前回の確認文を消す。次は両版のVM試験、自力修正枠1未使用。

## 完了記録（2026-12-14）

- 初回候補 65b64bf7089eaffcf7889bbda1c72fbab99d1224、[実装PR #187](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/187) を Main 39eeaf649f3af3cf7ca0d109b1d96cd5e4d35ec6 に統合。ツリー a17d1f7a6666caf5ddd70aad5747806b5f20eca5 一致。自力修正なし。
- Windows VMのEdgeで合成返済7円の保存確認を見送り、計上日を30日から31日へ変更。修正前は30日の説明が1件残り、期待0件に対して終了1。修正後は旧表示が消え、再確認は31日。適用月を2月に変更した際も旧表示が消え、未保存の版を維持し、1月に戻して保存・再読込を確認。
- Windows VMで候補と統合後の双方をSHAと転送ハッシュで照合。対象63件・全体1042件、個別77／68／86／28件、型・lint・整形・単一HTML照合・ビルド・Edge単一HTML・Web試験はすべて終了0。git diff --check 合格。
- 担当自身が codex exec で GPT-6.3 Astra／Medium、読み取り専用・一時実行の独立レビューを手配。終了0、必須0、任意1件（変更先の月をそのまま再確認・保存する試験の追加）。
- [必須CI 49159576959](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49159576959) は候補SHA一致、成功29・スキップ1・失敗0。通常バッジ・実機・本人試用は user_trial。
- 証跡SHA-256。red.log 606B5BE87F08BEA9E84D8FF977A7913BBC2122D0F597A03A67E20C045F10DEA8、green.log 7CC09ACD1648117255EFF4336A9C71B3D435B7C6B2A31104320CB4D1880BC170、review.txt 1C9254D4A4FB7AE6CFFB59AFBB8D329FB81DD435C37BAD58093169AEDC7511E9、ci.json F2F5D962E51F7117229BF2C14F7EC058CB7C88FA6BD8F101AC3F07CD4C6D2B4C、post.log B2E4A0D8F338FD32C3558D2E38D31B764BE14B5EEEC7E15203D55CD3CA7F6E86。
