---
schema: 1
id: TASK-118
title: "返済ファイル選び直し後のプレビューを古い読込エラーから守る"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-118
touches_paths: ["src/app/web/savings-view.ts","tools/test-savings-web.mjs","docs/ai/tasks/TASK-118.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ・実機・本人試用を後確認"
shared:
---

# TASK-118｜比較用返済ファイルの選び直し

- 独立レビュー必須。返済案の選択と保存対象の整合を試験済み差分と証拠で確認。
- 基準 820414f1dfb893dbf39e735762a4e796be48bffd。共通直接適用 695ca726d07518c27cb5a9759599df3df69d489a AGENTS.md・RULES.md。2026-12-14 00:35 ユーザー決定 Low試行（週間残29%）。DEV-03のレビュー付き実装Mediumから本件はAstra Lowに変更。独立レビューAstra Medium維持。
- 担当セッション方式、初回1、自力修正1、以後DEV-03。起票・実装・レビュー起動・作業枝と記録枝のpush・PR・合格時のMain統合許可。専用作業木と証拠を登録領域に分離。合成データのみ。VMで旧選択の失敗が新しい表示を上書きすることを確認し、最新選択の成功・失敗・保存、全体試験、ビルド、必須CI、統合後再試験。計算・形式・保存処理は維持。
- READY・ACTIVE・開いているPRなし。基準版の実際のonchangeを抽出した合成試験で、有効な新案7円の表示後に旧ファイルの不正JSONが解決するとエラーに戻ることを再現（終了1、検証関数は代替）。旧選択の完了は成功・失敗とも無視し、現在の選択の検証は保つ。
- 初回候補（本票と同じコミット）担当Astra Low。抽出した合成試験は修正後終了0。VMのシリアル接続がログイン待ちでタイムアウト。VM試験・ビルド・独立レビューは未判定。次は同一候補のVM試験。自力修正枠1未使用。
- 初回候補 29f034e4470b02504591f7db8f7658f9abebb452 はVM復旧後、修正前の画面再現終了1、修正後は対象63件・全体1042件・Web・ビルド合格、独立レビュー必須0。CI 49152322403 は本票の verification と ci の規定外値で終了1。2026-12-14 04:30 JST の指示でこの2項目を後続版の試験前・CI依頼前の規定値に訂正。製品・試験差分なし。担当・適用版・修正枠は維持し、後続版で再試験、再レビュー、CIを行う。

## 完了記録（2026-12-14）

- 後続候補 80ee5ee1f2c77e866bfc7d2869ab6a789bdc658e。初回から本票のみ変更。製品・試験は同一。[実装PR #185](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/185) を Main 6ad0c4e44920b5ba1a8d0e5cc78b147e1c004f3f に統合。ツリー be6b9377b124881586645bf0d53ed87eeccaa313 一致。
- 遅延した旧ファイルの不正JSONで新しい返済案の表示が失われることを修正前に画面で再現（終了1）。修正後は最新案を維持し、7円の反映と8円の比較用保存を確認。合成データのみ。
- 後続候補・統合後ともLinux VMで対象63件・全体1042件、個別77／68／86／28件、型・lint・整形・単一HTML照合・ビルド・Web画面試験がすべて終了0。git diff --check 合格。ローカルの規定検査は一時領域のアクセス拒否を専用領域の指定で解消し終了0。
- 担当自身が codex exec で GPT-6.3 Astra／Medium、読み取り専用・一時実行の独立再レビューを手配。終了0、必須0。任意1件は旧選択の遅延成功と最新選択の失敗を組み合わせる追加試験。
- [後続候補の必須CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49154426179) はSHA一致、成功29・スキップ1・失敗0。Windows単一HTMLとWeb試験を確認。通常バッジ・実機・本人試用は user_trial。
- 証跡SHA-256。red.log 6D01FB0A7E33C8B1F05807A50BF8236C630609BAD283A6FAC4704F983E957B1D、green-2.log 6449C28E50994480E23A3C696E53C710DDA843557CDA3D1320D220E4AF82C8F8、review2.txt 57617CDDE7ED202F4A0A9E864DCEF3011AD2A99F63349C21A95FC0B414710A9E、ci2.json 91360CDBB4769494E1FE72AC6FB5C63C0C001A0C353E6AFCEB49776B5DF70EA3、post-2.log BE28C4F18E5E7DF5CE0878D483EC1F446A8169F7A8CE4A4322D5C80A3882C57B。
