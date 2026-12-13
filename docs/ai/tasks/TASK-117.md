---
schema: 1
id: TASK-117
title: "貯金表の取込元を照合できないときに差分ありと誤表示しない"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-117
touches_paths: ["src/domain/savings-import.ts","src/app/web/savings-view.ts","tests/savings-import.test.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-117.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-117｜取込元を照合できない場合の貯金表の表示

- 独立レビュー必須。採用済み金額の表示判断に関わるため、試験済み候補全差分と試験証拠、取込・計算・保存の不変性を GPT-6.3 Astra／Medium、読み取り専用・一時実行で確認する。
- 基準Main a2fe36b35a21cd30dde85041d481cf91db46f6b0。入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。READY・ACTIVEなし。既存113の完了記録に残った任意指摘を実コードで再現し、独立した不具合として扱う。共通直接適用・読取 ai-dev-workflow 695ca726d07518c27cb5a9759599df3df69d489a の AGENTS.md・RULES.md。
- 返済を採用した後に比較用ファイルだけ解除した場合と、採用した給与案が参照できず別案だけ存在する場合に差分を断定しない。比較できない状態、一致、実際の変更を区別する。採用元・期間・金額・表・手動編集・保存形式・既存計算は変更しない。
- 受入条件は基準版の誤表示を合成画面で再現後、同じ操作で照合不可を案内、採用済みの表を維持、再読込と別プロファイルでも一致。比較用データを戻せば一致・変更を従来どおり判定。対象・全体・個別・merge_check、独立レビュー必須0、必須CI合格、統合後確認。実機・通常バッジ・本人試用はuser_trial。
- 担当セッション方式、初回1・自力修正1・以降DEV-03。運航指示で起票、実装、独立レビュー起動、作業枝・記録枝のpushとPR、合格時の両Main統合。ノートPCの登録領域で専用作業木と証拠を分離。Linux VMで合成試験、Windows固有の試験は必須CI。証拠保全後に専用資材を撤収。
- 修正前の基準版に回帰試験と本票のみ追加（ツリー 736ac5cc39747e8cc39c430cc5e85350b181b19d）。Linux VMで合成返済7円を採用後、比較用8円を解除しても「差分あり・未反映（参照元なし）」と表示、画面試験終了1。単体2件も true を返して終了1。比較可能な取込元は予算・給与では種類とID、返済では選択中の比較用ファイルで判定する。

## 完了記録（2026-12-14）

- 初回候補 19eabfa50e5df51094e70805ee224074a8d70f25。[製品PR #183](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/183) で Main 1e5bb17c775a0870c2ec7500fd977dfdb4680868 に統合。候補と統合版のツリー e6de6cc4a39b988b3612b88c95973196ba944841 一致。
- 修正前と同じ回帰試験で、比較元を解除すると「参照元なし・照合不可」と表示し、同額を戻すと警告なし、変更額では差分あり。2プロファイル、再読込、320px、採用値・表の保持を確認。Linux VMの対象83件・全体1042件、個別77・68・86・28件、型・lint・整形・単一HTML照合・ブラウザー試験すべて終了0。合成データのみ。
- 指定の独立レビュー（codex exec、GPT-6.3 Astra／Medium、読み取り専用、--ephemeral）終了0、必須0件。任意1件は別IDの給与案が異額の場合の試験追加。今回は同額の別IDと同一IDの変更を確認。
- [必須CI 49145817551](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49145817551) は候補SHA一致、初回成功29ステップ、スキップ1、失敗0。Windows Edge単一HTMLおよび比較解除・再読込の成功ログを照合。統合後にもVMで対象83件・全体1042件・単一HTML照合・Web画面試験を再実行し終了0。通常バッジ・実機・本人試用は user_trial に保留。
- 専用証跡SHA-256。red.log 443DA29B883C84B23AB5307F4A0744746A900FFF67CB398F0A43189656B7F206、green.log 1025E2CB315D1D09D55A6F3E0CB11EFF262C559F23750AF084832998FB6C82C3、review1.txt 87303AB96E8BCA20F4BEAAD29E5D17C0A9F5EB6E581000B0470BBFCC0A1C0806、ci.json 4904912A877951DE4718114269088DF1BBF30B08713D980336C82E547AECE7EE、post.log 0131BE48AD2AC0C568CC519A6A664CA121DE3302579F71C702F5694D3D0610C7。
