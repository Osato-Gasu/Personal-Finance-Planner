---
schema: 1
id: TASK-113
title: "月末実績・予算・給与・返済計画を貯金表につなぐ"
kind: feature
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-113
touches_paths: ["src/modules/overview/repayment-view.ts","docs/ai/PRODUCT_IDENTITIES.yml","src/app/web/savings-view.ts","src/app/web/savings-edit.ts","src/app/web/savings.css","docs/product/**","src/modules/**","src/domain/**","src/data/**","tests/**","tools/**","Personal-Finance-Planner.html","docs/ai/tasks/TASK-113.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：iPhone実機、本人原表照合、通常入口・バッジと本人試用は後確認"
shared:
---

# TASK-113｜月末実績・予算・給与・返済計画を貯金表につなぐ

- 固定設計・許可・運用・端末と試験枠：[共通設計](../design/savings-and-web-20261213.md)。設計基点 `224dc6f27ee73492a2b8e093eee416fa81d2c8f0`、共通読取・適用版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60`。依存：[TASK-112](TASK-112.md) の統合成果。本記録は実装着手・発注ではない。
- 対象メンバーの最新確定月・有効な訂正版の現預金を基準年月・対象付きで参照。手動基準を優先でき、確定前・欠落を0扱いしない。既存源からの読み取りは純粋、開始残高の基準以前は二重計上しない。予算・給与・返済は取込操作のみで採用、変更は差分バッジで示す。対象月の明示で新リビジョン。返済の一括再生成は対応する取込行だけ入れ替え、手入力や月別上書きは残す。旧モジュール、既存月別積立・返済シミュレーションは変更しない。
- 合成で確定／未確定／欠損・他メンバー・訂正前後と手動値、差分が出ても反映前不変、指定月以降の反映、同一の返済同期2回で重複なし、変更された返済の置換と手入力等の保持、元モジュールに書込みなし。採用元・採用版／値・適用月を保存して再読込／別端末でも同じ差分・再生成を得る。製品要件では貯金表への採用だけを明示操作とし、既存モジュールの即時参照は維持する。12月〜5月の合成全行で連携後を確認し、本人の原表での同じ照合は承認済みuser_trialに分ける。独立実装レビュー：要（源の正本、採用境界、金額と二重計上）。

## 着手追補

- 運航GO。Main 020e944caf71fb2eb91f2afdf08cfe403ab2fef7 の入口・PROJECT・BACKLOG・依存112のDONE・作業枝と稼働を照合。適用版は固定、最新読取は共通 695ca726d07518c27cb5a9759599df3df69d489a の AGENTS.md、RULES.md。
- 追加許可により製品要件のハッシュ同期に限り照合表を、確定実績の自動参照・明示取込・差分バッジに限り同期版の savings-view.ts、savings-edit.ts、savings.css を対象に追加。合成のみ。VM試験、指定独立レビュー、push・必須CI・合格後の統合とDONE記録を担当。実機・原表・本人試用は後確認。
- 返済計画は一時試算で保存元なし。運航の追加承認により既存画面の選択案から本人操作で月別支払額をファイル出力する例外を追加。計算式は不変。比較用と採用済みの支払予定は貯金表側のみで保持し、反映を別操作にする。
- VM準備時にWindowsゲストの展開が容量不足で失敗。専用資材のみ撤収し、Linux VMに切替。署名確認したNode 24.24.0、Chromium 158、合成データのみ。返済画面はVM内の合成HTTP入口で基準案と比較案の月別出力を確認。Windows固有の起動と単一HTML試験は必須CIで確認する。ホストでの代替試験なし。
- 初回候補 ddde9a8859415337ff1fa2c6898f36e4a0b2b590 はVM対象79件・全体1038件・画面試験合格。独立レビュー必須2件につき未push。自力修正で取込行の手動編集を保護される月別設定に限定し、採用履歴・差分を適用期間別に管理。任意2件も比較解除と出力形式の案内で対応。

## 完了記録（2026-12-14）

- 自力修正 20c8564df2d3256681726efd845e2419cb85c814 の単一HTML鮮度検査が終了1。VM生成物を同期し、最終候補 78cc2e22db2b6fce80f32499bc0bc70eb61fddac で再検証。[製品PR #181](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/181) を Main dab3fefc29d21415276e2aead4c2dc3e7a3a4e18 に統合。両ツリー 86977a4a2715fb074234474e0061e430a462363f 一致。
- 合成データで対象81件、全体1040件、個別77・68・86・28件、型・lint・整形・単一HTML照合、返済2案の明示出力・差分・再読込・別端末を含むVM試験は終了0。独立再レビュー（GPT-6.3 Astra／Medium、読み取り専用、--ephemeral）終了0、必須0件。任意1件は返済比較解除時の「差分あり・未反映（参照元なし）」を照合不可と区別する表示改善。採用値への影響なし。候補変更なし。
- [必須CI初回](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49134797623/attempts/1) はWindows Edgeの単一HTML合格後、合成版のService Worker更新後の再遷移（tools/test-web.mjs 516行）で30秒タイムアウト、終了1。同期版の貯金表試験より前。試験本体・ビルド定義・依存ロック・CI定義に差分なし。Linux VMで変更前Mainと候補の合成版を別々にビルドし、配信7ファイルのSHA-256一致を確認。環境依存の一時失敗と判断し、運航承認に従い同じSHA・条件で1回だけ再実行。直接原因は未確定。
- [必須CI再実行](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49134797623/attempts/2) は成功29、失敗0、スキップ1、照合終了0。Windows Edgeの単一HTML、合成版の更新とオフライン、同期版の貯金表と2プロファイルの成功ログを照合。統合後もLinux VMで対象81件、全体1040件、単一HTML照合、合成版7ファイル一致、ブラウザー試験を再確認し終了0。
- 証跡SHA-256。vm3.log 59FFE88D7CED2E7D8E9A5EA60AA977DD7A8E590D7ADE2167A5E3A76F4835D2AB、review3.txt 47B4759597B1CD7873D468F1FF350DF4E30DA0C06115F5E9E0FA46AA783DE38F、synthetic-same.log 01AF98F0E4208650C7639061E9D88E49A4EC3D1A67C0958C8BE61794CDCC571C、ci-attempt2.json 7807D5AB98E81B9271D566C8379F5ACB266E3762129BB0FB66A101422EF6A812、post-vm.log 92FF1B014A7D5E21944807E493A93E1B1E18F9A99ABFBB499A9D80583E7E66F4。
- 実データ移行・本配備・課金・資格操作なし。本人原表・実機・通常入口・バッジ・本人試用は user_trial で後確認。
