---
schema: 1
id: TASK-066
title: "標準JSONを保存・書き出し・復元で同じ容量境界にする"
kind: fix
status: MERGED
mode: strict
risk: high
owner: Gemini 4 Neon (Low)
branch: work/TASK-066
touches_paths: ["src/data/storage-repository.ts","src/data/file-storage.ts","src/data/portable-storage.ts","src/modules/settings/settings-view.ts","tests/storage-repository.test.ts","tests/backup.test.ts","tests/file-storage.test.ts","tests/portable-storage.test.ts","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-066.md"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: "統合済み。両機確認の残りを照合"
shared:
---

# TASK-066｜標準JSONを保存・書き出し・復元で同じ容量境界にする

報告 #18。[分割と共通条件](../drafts/confirmed-fixes-20261208.md)。

**独立実装レビュー：要。** 保存・書出し・復元の互換性とデータ保全。 正式な候補SHAと受入・回帰の証拠を照合する。別TASKの固定条件は変更しない。

## 範囲・合格条件

標準AppState JSONの実際に出力するUTF-8バイトを既存の復元上限1,000,000に揃える。月末実績の有無で容量だけが変わらないよう、通常保存・標準エクスポート・明示復元で同じ契約を使う。境界ちょうどを許容、超過は成功として書込み・ダウンロード履歴・プレビュー確定を行わず理由を出す。対象は容量であり、月末実績を特定経路で復元できない既存の安全条件と、別形式の完全アーカイブの上限・契約は変更しない。
月末項目なし／空／あり、ASCII・多バイト、整形済み出力の上限直前／同値／超過を対照。許可される同一条件で書出し→読込み→復元が同値、失敗・取消は保存0。既存の上限超過データは読取・既存の正規退避を壊さず、標準形式では復元できないことを明示。復元不可のファイルを通常の成功バックアップにしない。保存を経由する全経路を照合し、既存完全アーカイブ経路に容量制約を誤適用しない。

## 共通の実施条件

- 基準：Project Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`。入口・PROJECT・BACKLOG・関連コードを照合。共通Main読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（AGENTS.md／RULES.md）。新規TASKはProjectの直接適用経路。開始・再開・引継ぎと所定の区切りの最新版照合、既存固定経路の維持、正式採番／作業枝／許可の再照合は運航が担当。既存ルールの改訂なし。担当・方式の途中変更はDEV-03の正規引継ぎで可能。単一書き手、証拠と既存枠を保全する。
- 検証：各受入と関連回帰は合成のみ。固定した候補のProject既定 merge_check（型・lint・format・全体試験・launcher鮮度・差分確認）、正規ビルドと生成単一HTMLを照合。同版の原票・起動経路・試験実行有無を記録。コード変更を入れるTASKはノートPC Windows標準Edgeの隔離プロファイルで既定のポータブル確認と対象の代表操作。バッジの登録済み自宅PC／ノートPCと3段階・管理PCをProject／DEV-05の通常条件で照合する。実機でだけ実証すべき事項は自動試験で代用しない。本人操作の要否もProjectに従い、実データや通常プロファイルでの検証は不要。
- 保存スキーマ、制度ルールの出典・適用期間、既存端数規則、データの分離と保全、外部通信なしの単一HTMLを維持。補助試験・配布物はこのTASKの変更に必要な分だけ。前提と違う実装・仕様が見つかれば影響部分だけ設計へ戻し、独立なTASKは続行。設計レビューは実装レビューではない。本人の実装GO、push／PR・統合等の許可は別。運航の手番であり、本記録は発注しない。

## 実施記録

- 着手条件：運航判断での着手（2026-12-08）、設計固定版 `b2e8dde5adff4e15a23cb388b1015f42fde8ab62`、基準 Main `009f0bfd1c4d4e3c0395c1b77598ff52bc0d671b`、共通規定読取版 `15fa4c63cca667a12c1e68e1d16f99a649a47c6f`（`AGENTS.md`・`RULES.md`）。
- 方式・許可：担当セッション方式（DEV-03）。実装可・ノートPC側未push確認まで可・push不可（両機確認待ち）・main統合不可（別途許可待ち）。
- 着手解釈（DEV-01）：
  - 今回変えること：`StorageRepository` の `save()`・`export()`・`prepareImport()`・`commitImport()` で、実際に出力する標準 AppState JSON（`JSON.stringify(state, null, 2)`）の UTF-8 バイト長を `MAX_IMPORT_BYTES`（1,000,000）以下に統一し、月末実績の有無による差をなくす。超過時は書込み・ダウンロード履歴更新・プレビュー確定を行わず、標準形式では復元できない旨の理由を返す。
  - 守る境界：既存の上限超過データの `load()` および `portable-storage.ts` の完全アーカイブ（`maxPortableArchiveBytes`）・`normalizeState()` の読取と正規退避、および `allowMonthEndRestore === false` 時の月末実績復元禁止条件は変更しない。
  - 合格とする条件：月末項目なし／空／あり・ASCII／多バイト・上限直前／同値／超過の対照試験、書出し→読込み→復元の同値性、失敗・取消時の保存不変、完全アーカイブ非干渉、`merge_check`・独立実装レビュー（Astra/Medium）・Windows Edge 隔離プロファイルでのポータブル確認がすべて PASS すること。
- 変更概要：
  - `src/data/storage-repository.ts`：`serializeStandardJson()` を追加し、`save()`・`export()`・`prepareImport()`（および `commitImport()` 経由の `save()`）で、実際に出力する標準 AppState JSON（`monthEnds` 省略時は `[]` として正規化した `JSON.stringify(normalized, null, 2)`）の UTF-8 バイト長を `MAX_IMPORT_BYTES`（1,000,000）以下に統一。月末実績の有無による条件分岐を廃止し、超過時は標準形式では保存・書き出し・復元できない旨のエラーを送出。`load()` は既存の上限超過データをそのまま読取可能に維持。
  - `tests/storage-repository.test.ts`・`tests/backup.test.ts`・`tests/portable-storage.test.ts`：月末項目なし／空／あり × ASCII／多バイト × 上限直前／同値／超過の対照試験、書出し→読込み→復元の同値性、compact JSON の展開後超過拒否、既存超過データの読取維持と標準エクスポート拒否、`saveBackup()` 失敗時の非ダウンロード・履歴未更新、`allowMonthEndRestore=false` 維持、完全アーカイブ（`completeArchive`）への非干渉を追加。
  - `Personal-Finance-Planner.html`：正規ビルド同期済み（416,031 bytes）。
- 候補履歴（DEV-03／DEV-05）：
  - 候補1 `99b5f6261513c1e76311a1a58fdcf827daf1e7a3`｜担当：Gemini 4 Neon (Low)｜独立レビュー R1（Astra/Medium）：FAIL（必須3件：既存引き継ぎ記録の `validatedReceipt` 失敗、旧スキーマ超過データの `load()` 書き戻し失敗、境界ちょうど初回 `saveBackup()` の履歴保存失敗）｜次：担当セッション自力修正（1/1回）
  - 候補2 `1aab59b315c01ce7d1f0c6a4d436257087eb2b29`｜担当：Gemini 4 Neon (Low)｜独立レビュー R2（Astra/Medium）：FAIL（必須1件：未引き継ぎの旧共有データの初回引き継ぎ `inherit()` が整形後超過で失敗）｜次：支援1枠目（Codex GPT-6.2 Sol／High）
  - 候補3 `4de226d032b1abd40da42da05daee01fb38cd61e`｜担当：支援1枠目（Codex GPT-6.2 Sol／High）修正案を初回実装担当（Gemini 4 Neon (Low)）が取り込み・検証｜独立レビュー R3（Astra/Medium）：**PASS**（必須0件・任意0件）、全自動検証 PASS（36 files / 742 tests、`verify:launcher` 416,032 bytes）、Windows 標準 Edge 158.0.4370.45 隔離プロファイル `npm run test:portable`：**PASS**（`runtimeRequests=0, consoleErrors=0, pageErrors=0`）｜残り自力修正枠：0/1、残り支援枠：4/5｜次：自宅PC側の未push確認待ち（両機揃うまで未push、main統合は本人別途許可待ち）

## 記録の照合（2026-12-10）

統合後に状態欄を実態へ合わせた追記。過去の記述はその時点の記録として残す。今回は試験・実機確認を実行していない。

- 統合：[PR #78](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/78)。候補（PR head）`59efc7eaa015940ea48ac65cd73790b734c48906`、統合コミット `fe00ab7e7a2266851ef3d4ba2718a971e42673e3`。head と統合コミットのツリー：同一。
- 独立実装レビュー：R3（Astra／Medium）合格（候補 4de226d）。main 取り込み後の head 59efc7e は再検証の記録のみで、再レビューの記録なし。
- 実機：ノートPCの統合後 main で test:portable 合格（担当セッションの返却報告）。
- 未確認：自宅PC／開発PCの未push・push済み段階、開発PCの統合後 Main 確認、取り込み後 head の独立再レビュー。
