---
schema: 1
id: TASK-126
title: "開始残高を自動参照に切り替えたら手動入力のエラーを消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-126
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-126.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-126｜貯金表の開始残高と入力エラー

- 独立レビュー要。本人指定と保存前表示の回帰防止のため、別担当が全差分と同一候補SHAのWindows VM原票を照合し、必須指摘0件を確認する。基準Main 4563513804e7360047128916f5c51cf6284c4eab。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働照合済み。READYなし。TASK-113の実績連携、TASK-124・125の繰り返し収支の編集とは別の計算条件画面が対象。
- 共通直接適用 ab69cf3a010f2a056ea51a433b7cd4bd47618471 の AGENTS.md・RULES.md。着手時の最新読取版も同じ。進行役が2026-12-14 21:53:31 JSTにOrca週間残97%を確認。本人指定の担当セッション方式でGPT-6.3 Astra／Mediumが実装とVM試験を担当。初回1・自力修正1、以後DEV-03。本人許可に基づき進行役が独立レビュー手配・作業枝push・両PR・Main統合を担当する。
- 手動の開始残高に小数を入力して保存確認した後、自動参照に切り替えた時点で対象外になった整数エラーを消す。手動に戻すと入力値を保持し、再確認すると再びエラーになること、ここまで保存版が変わらず、整数に直すと従来どおり保存・計算できることを確認する。参照元・計算・保存形式は変えない。
- TASK専用のcheckout・evidenceとWindows VMの専用領域で合成データのみ使用。ループバックのWebでHTTP 200と試験認証後の貯金表、対象・全体試験、merge_check、Edge単一HTML、統合後の再試験を確認する。通常バッジの同期・本人試用は後確認。統合後確認と証拠保全後に専用一時物を撤収する。
- 試験前の共通最新読取版は適用版と同一。基準に回帰検査だけを加えたツリー e15e3d5a1ff2bb7ae5c9cf988a421aab3431a17d で、手動開始残高に1.5円を入力して保存確認し、自動参照に切り替えると欄は無効になったが整数エラーが1件残った（期待0、Windows VMのtest:web終了1）。
- 初回候補は本票と同じコミット。実装担当がVMで検証後、進行役が独立レビューへ渡す。残り6枠。

- 候補 260bc5ad75d4c9e06af5ef7f01d80ed96da18043（1件、残6）。Windows VMでWeb 3形態、対象63件、全体1042件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・整形・launcher・ビルド・Edge単一HTML 6経路、差分検査が終了0。SSH復旧後に原票とアーカイブ16点を照合。
- 正式DEV-04は本人指定の codex exec -m gpt-6.3-astra、Medium、read-only、--ephemeral で終了0。必須0件・任意1件。方式変更で無関係なエラーも一時的に消えるが、再確認で検出して不正保存を防ぐため今回は変更しない。レビュー時の共通版は適用版と同じ。
- [PR #201](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/201) の枝先 8aeb4aff34cbbc5b2c6636d4c5d19eaca7112e57 は判定記録だけの更新。[Governance CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49299142192) 成功。VM全13工程を再実行し終了0。同じ指定の独立DEV-04再確認は終了0、必須0件・任意1件（既出）、新規指摘なし。
- Main 2b385888b81d1db1d69697acd49f98a801104853 は枝先と同一ツリー。統合後もWindows VMでWeb・対象63件・全体1042件・個別77／68／86／28件・型・lint・整形・launcher・ビルド・Edge単一HTML 6経路の全13工程が終了0。共通最新読取は統合・再試験・完了記録とも適用版と同一。
- ホスト保全済みの依存資材とハッシュが一致するVM重複分を整理し、空き291373056→508465152バイト。接続回復後に統合前後の原票26点とアーカイブ2点のSHA-256を照合、専用領域はログ40点を含め復旧可能に退避。統合後アーカイブSHA-256 7B8391E493AEA4A695CC3A39C4346508607F8DD79AD868755BD409A3D2798C71。通常バッジと本人試用は後確認。
