---
schema: 1
id: TASK-112
title: "貯金シミュレーション表と個別編集・CSVを追加する"
kind: feature
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-112
touches_paths: ["docs/ai/PRODUCT_IDENTITIES.yml","docs/product/**","src/modules/**","src/app/**","src/styles/**","tests/**","tools/**","Personal-Finance-Planner.html","docs/ai/tasks/TASK-112.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：本人原表照合、iPhone実機、通常入口・バッジ・本人試用を後確認"
shared:
---

# TASK-112｜貯金シミュレーション表と個別編集・CSVを追加する

- 固定設計・許可・運用・端末と試験枠：[共通設計](../design/savings-and-web-20261213.md)。設計基点 `224dc6f27ee73492a2b8e093eee416fa81d2c8f0`、共通読取・適用版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60`。依存：[TASK-111](TASK-111.md) の統合成果。本記録は実装着手・発注ではない。
- 単一シナリオの費目・月日・収支・残高に、折りたたみの2階層入力、最低残高と日付、月末、警告を表示。適用範囲は「この月だけ」既定、「この月以降」「元ルール」の選択と実際の影響期間を保存前に示す。取消・409・オフラインでは確定扱いしない。
- CSVは現在の表を本人操作で書き出し、Sheetsで開ける。Sheets API・自動送信なし。費目などの文字列は引用・改行・先頭の式相当表記をリテラル扱いにし、収支・残高の数値列は数値として読める。320pxで横はみ出しなし。VMで表・折りたたみ・三範囲・CSV、PC／iPhoneの画面と同期、合成期待表との一致を確認。製品要件に表・編集・書出しの契約を反映。本人原表の照合は別のuser_trial。独立実装レビュー：要（支出等の表示・保存・CSVへの書出し範囲）。

## 着手記録

- 運航の着手GO。Main dc75ade7b87da0899d7c24d9048d95ea2d9b0a28 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。先行111は製品PR #177、記録PR #178で統合・DONE。共通適用版は固定のまま、最新読取 695ca726d07518c27cb5a9759599df3df69d489a の AGENTS.md・RULES.md は同内容。
- 着手前の原票SHA-256 1EFF3F525E21E1CFA9A775767BDF33F075BE78A4A4A49A142B7444DC265E9176 は要件更新に必須の照合表を対象外としていた。運航の追加許可により docs/ai/PRODUCT_IDENTITIES.yml は変更した製品文書のハッシュ同期に限り追加。その他の範囲は不変。
- 担当セッションで実装、指定の独立レビュー、作業枝push、PR・必須CI、全門合格後の統合とDONE記録を実施。初回1、自力1、支援5が上限。登録領域の専用checkout・tmp・evidenceを分離し証拠保全後に専用資材を撤収。合成のみ。実機・通常入口・バッジ・本人試用はuser_trial。実績の自動解決と既存連携は113。
- 初回 d16c67cb7d999ec86b6b2e37103b3e0c2bf2d3a7 はローカル15検査が終了0。Windows VMは他接続と空き約34MBのため、ブラウザー試験は共通既定のLinux VMで実行。Chromium 158.0.8127.107 で金額入力方法の厳密なラベル検索が30秒で失敗（終了1）。自力修正で選択欄の名前を明示し、同一試験が終了0。検査条件の緩和なし。Windows固有の判定は必須CIで確認。
- 自力修正 b34779a17c5c23159c5bf18b68bca37933d86060 は対象51件・全体1026件・VM合格、指定独立レビューで必須1件、任意1件。表示終了月を短縮すると翌月の残高超過を見逃すため未push。支援第1枠（GPT-6.3 Astra／Medium）の隔離差分を担当が取り込み、保存確認前に初期6か月・表示終了月・全改定・確定月別設定・単発の最終月まで検査。境界試験7件追加。任意は繰り返し初回の実計上月の併記。

## 完了記録（2026-12-14）

- 候補 bf37c8c9e986bc10dfe389c3485124fe9011d758（3/7、支援1/5）。[製品PR #179](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/179) を Main b032d9f7aaf1509127a65861440587639adab6d9 に統合。候補と統合版のツリーはともに 1efbe430d0c2422ea4a27a5b73c7ce44a5e7c2af。
- 対象58件、全体1033件、規約・型・整形・単一HTML照合等の15検査すべて終了0。合成データでLinux VMのChromiumを使用し、320px・6か月11行、折りたたみ、三範囲の編集、CSV、別プロファイル、409・切断時の閲覧を確認。独立再レビュー（GPT-6.3 Astra／Medium、読み取り専用、--ephemeral）終了0、必須0件。任意1件は適用開始月と実際の初回計上月が異なる場合の併記で、今回は適用開始月を表示。
- [必須CI 49127276567](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49127276567) は候補SHA一致、成功29ステップ・スキップ1・失敗0、照合終了0。統合版で差分検査・対象58件・全体1033件・単一HTML照合・同期版ビルド、VMで同じブラウザー試験を再確認し、すべて終了0。VMと統合版の試験2本・JS・CSS・サービスワーカーのハッシュ一致。
- 候補別証跡のSHA-256。results.txt E049ACB6B3A478372D7BE8346B1AD9F4B48D4922C98DEC596EB1BF5E9C259D52、review.txt A4154F66A370623007A4700EAF1DE1B067630666A7301981F023F0DCAB147D38、ci-completed.json 591AA568AC2C13ACE56A3525E99F11AE117E36A5B5C3F0E263AAC94B17BA6EEB、post.txt 9E4D155993CB91E865BBCD898E293D44D2184183247AE9358B328DCF7744CDAD、post-vm.log 85BEB9E2A93081F5B73CCFB7EE5EAACC58B3ADC291651660731483874427846E。
- 実データ移行・本配備・課金・外部サービスへのデータ送信なし。本人原表と実機等は user_trial で後確認。次段113の着手は別途運航判断。
