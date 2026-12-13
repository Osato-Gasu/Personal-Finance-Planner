---
schema: 1
id: TASK-120
title: "比較用返済ファイルを選び直したら前の保存確認を消す"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-120
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-120.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-120｜比較用返済ファイルの保存確認

- 2026-12-14 PCN-HN2402。基準8950c0381adf94ed799c8a19329ef9e80b8fa7e0。READYなし。TASK-118は非同期プレビュー、119は取込日・月。比較用ファイルの保存確認を見送って選択を変えた直後に旧確認文が消えることを確認する。無効ファイル・解除・再選択・再確認、未保存の版、既存の比較保存と取込を守る。担当セッション方式。初回1・自力修正1、以後DEV-03。独立レビュー要（保存前表示・選択整合、全差分と同一SHAの試験証拠、必須0）。巡回指示で起票・実装・レビュー起動・両枝push・PR・合格後の両Main統合を許可。共通直接適用 695ca726d07518c27cb5a9759599df3df69d489a AGENTS.md・RULES.md。2026-12-14 00:35 ユーザー決定Low試行、06:00巡回時Codex週間残25%（10%以上）。DEV-03のレビュー付き実装Mediumとの差異は実装Astra Lowのみ。独立担当はdelegate_taskのGPT-6.3 Astra／Medium・読み取り専用、書込禁止。担当専用 Development/work/Personal-Finance-Planner/TASK-120 のcheckout、evidenceとWindows VM同相対パスの合成試験用資材。統合後試験・証拠照合後に専用一時物のみ復旧可能に撤収。通常バッジ・本人試用はuser_trial。
- 入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。修正前ツリー cd24fb8ee8e2ca3bc7ea70dd4b61658d3972f6e9 は基準に回帰試験だけ追加。Windows VMのEdgeで合成の基準案の保存を見送り、比較案を選択。新しいプレビューの下に以前の保存確認が1件残った（期待0、test:web 終了1）。読み込み開始時に比較用の確認文だけ消す。保存形式・計算・非同期処理の採用条件は変更しない。
- 初回候補は本票と同じコミット。合格条件は選び直しと選択解除で旧確認文0件、再確認は最新の案、確定まで保存版不変。対象・回帰・merge_check・単一HTMLとWebをVMで確認し、独立レビュー後に統合して再試験する。

## 完了記録（2026-12-14）

- 初回候補 3abcdf1329f3a07f831ff12328d128e05442eab8 を [PR #189](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/189) で Main a3d20d49342cd1c2f22e67bfb528f86519397176 に統合。ツリー 87ba9760f13765df0611e906c3061ef5913c89fd 一致。自力修正なし。再開時・試験時・統合前の共通読取版は上記適用版と同じ。
- delegate_task 初回は承認待ちで取消。別の独立担当（GPT-6.3 Astra／Medium、読み取り専用、書込なし）が全3ファイルの差分と同一SHAの試験証拠、転送資材483ファイルを照合し必須0、任意0。GitHub Actionsは未依頼、VMでmerge_checkを実施。
- 候補と統合後ともにWindows VMで対象63件・全体1042件、個別77／68／86／28件、型・lint・整形・単一HTML照合、git diff --check 合格。候補のEdge・Webは終了0。統合後初回は空き140759040バイトで開始し、単一HTMLの「運航側の切替記録」待ちが30秒を超え終了1、後続Webは未実施。その後SSH終了255。試験コードと単一HTMLは基準版から不変。環境要因が疑われるが原因未確定。
- 排他確認後、証拠保全済みTASK-119の退避資材7045ファイルをホストへ移し全ハッシュ照合。空き1106571264→1351688192バイト。同じ統合SHA・同じHTML・待ち時間変更なしで未合格分のみ再実行。Edge単一HTMLと後続Webともに終了0。除外なし。再試験後のSSH切断時は接続者不在を確認して通常再起動。原本照合後、VM専用資材9点を復旧可能に退避しログ14点保持。
- 証拠SHA-256。初回post.log 09F6A52D3DBD9850FCBE2CFF243CB579FC64BA4A0ED1136007D3C568E3E3961E、recovery.log A7D7EF24079054C43B799D2B72A853FC65AE7BF0DB88E5A0C248F97ED9FE2AFF、review.txt 516796ED82234354F0294E3F4631AF0733954DBDA9D3EC7F520EBA481450ED63。
