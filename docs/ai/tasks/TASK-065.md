---
schema: 1
id: TASK-065
title: "移行保存に失敗しても検証済み旧保存を読めるようにする"
kind: fix
status: MERGED
mode: strict
risk: high
owner: Gemini 4 Neon (Low)
branch: work/TASK-065
touches_paths: ["src/data/storage-repository.ts","tests/migration-repository.test.ts","tests/storage-repository.test.ts","tests/schema-v3.test.ts","Personal-Finance-Planner.html","docs/ai/tasks/TASK-065.md"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: "開発PCの統合後 Main 確認の記録を照合"
shared:
---

# TASK-065｜移行保存に失敗しても検証済み旧保存を読めるようにする

報告 #7後半。[分割と共通条件](../drafts/confirmed-fixes-20261208.md)。

**独立実装レビュー：要。** 移行・書込失敗時のデータ保全。 正式な候補SHAと受入・回帰の証拠を照合する。別TASKの固定条件は変更しない。

## 範囲・合格条件

固定Mainの通常製品はHTTP／file://とも現行キーから読取り、旧キー直読分岐はリポジトリの互換契約と試験で確認。通常の製品起動時にこの例外が起こるとは扱わない。製品UIに新たな処理を入れるのは、当該契約へ到達する正規呼出元を確認できた場合だけ。 今回の変更範囲はリポジトリ契約と試験に限り、UI配線は含めない。

旧キーを直接返す正規対象のリポジトリ経路で、検証済みの変換結果と確定保存を分離する。適用できる保存ゲートを移行が勝手に迂回しない。確定していない結果は成功保存・現在の確定世代にせず、読み出せる内容と保存失敗を呼出元に結果として区別して返す。確定の有無が不明なら元の移行バイトは保全し、旧キーに触れず、失敗後の現行キーの状態を不明として区別し、正本を確認しないまま再書込みしない。正常な保存・既存の明示保存動作は維持し、旧バイトは削除しない。読取・JSON破損・スキーマ不正、破損現行が優先される場合まで握りつぶさず、初期状態に化けさせない。
旧→現行の正常例、保存拒否・書込み前後の失敗を区別した試験、保存できないときも検証済み状態が読めること、旧バイトと既存の確定状態・成功時刻の不変、失敗後に現行キーが変更されていないことを独立に確認できた場合と不明な場合の区別を確認。通常のHTTP起動仕様の改訂は#8のみ。

## 共通の実施条件

- 基準：Project Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`。入口・PROJECT・BACKLOG・関連コードを照合。共通Main読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（AGENTS.md／RULES.md）。新規TASKはProjectの直接適用経路。開始・再開・引継ぎと所定の区切りの最新版照合、既存固定経路の維持、正式採番／作業枝／許可の再照合は運航が担当。既存ルールの改訂なし。担当・方式の途中変更はDEV-03の正規引継ぎで可能。単一書き手、証拠と既存枠を保全する。
- 検証：各受入と関連回帰は合成のみ。固定した候補のProject既定 merge_check（型・lint・format・全体試験・launcher鮮度・差分確認）、正規ビルドと生成単一HTMLを照合。同版の原票・起動経路・試験実行有無を記録。コード変更を入れるTASKはノートPC Windows標準Edgeの隔離プロファイルで既定のポータブル確認と対象の代表操作。バッジの登録済み自宅PC／ノートPCと3段階・管理PCをProject／DEV-05の通常条件で照合する。実機でだけ実証すべき事項は自動試験で代用しない。本人操作の要否もProjectに従い、実データや通常プロファイルでの検証は不要。
- 保存スキーマ、制度ルールの出典・適用期間、既存端数規則、データの分離と保全、外部通信なしの単一HTMLを維持。補助試験・配布物はこのTASKの変更に必要な分だけ。前提と違う実装・仕様が見つかれば影響部分だけ設計へ戻し、独立なTASKは続行。設計レビューは実装レビューではない。本人の実装GO、push／PR・統合等の許可は別。運航の手番であり、本記録は発注しない。

## 実施記録

- 着手条件：本人実装GO（2026-12-08 12:15 JST）、設計固定版 `b2e8dde5adff4e15a23cb388b1015f42fde8ab62`、基準 Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`、共通規定読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（`AGENTS.md`・`RULES.md`）。
- 方式・許可：担当セッション方式（DEV-03）。実装可・push可・main統合不可（別途許可待ち）。
- TASK-066 との重なり記録：`StorageRepository.save()` / `#assertSavable()` の容量上限チェック（`MAX_IMPORT_BYTES`）は既存仕様のまま維持し、TASK-066 の容量境界統一には踏み込んでいない。移行保存 `#tryPersistMigrated()` も同じ `#assertSavable()` を経由するため、TASK-066 で容量チェックを統一する際は `#assertSavable()` をそのまま更新できる。
- 変更概要：
  - `src/data/storage-repository.ts`：`loadWithStatus()`（`LoadResult`）を追加し、旧キー（v9〜v1）からの移行読取りで検証済み変換結果の返却と移行保存（`#tryPersistMigrated`）を分離。保存拒否（`reason: "rejected"`）と書込み失敗（`reason: "write-failed"`）、および失敗後の現行キー未変更確認（`currentKeyState: "unchanged" | "unknown"`）を区別して返す。`load()` は `loadWithStatus().state` を返し、移行保存失敗で読み取り自体が死なないようにした。読取・JSON破損・スキーマ不正・破損現行優先時は従来通り例外を送出。
  - `tests/migration-repository.test.ts`・`tests/storage-repository.test.ts`・`tests/schema-v3.test.ts`：正常移行、保存拒否、書込み前後失敗、復元失敗・確認不能時の `unknown` 区別、`empty` / `current` の状態契約を検証。
  - `Personal-Finance-Planner.html`：正規ビルド同期済み（416,228 bytes）。
- 候補履歴（DEV-03／DEV-05）：
  - 候補1 `753f0edb3f55293bb7a816feade078ef5f577d7b`｜担当：Gemini 4 Neon (Low)｜独立レビュー R1（Astra/Medium）：FAIL（必須2件：移行保存直前の競合現行キー上書き、書込み失敗時の別書き手データ削除と `unchanged` 誤報告）｜次：担当セッション自力修正（1/1回）
  - 候補2 `0fec8f04f21951e6b1b77ffcaf202f42346ccbce`｜担当：Gemini 4 Neon (Low)｜独立レビュー R2（Astra/Medium）：FAIL（必須1件：書込み失敗後に現行値が移行結果と一致しても書込み元を区別できないため削除せず保持し `unknown` を返すこと）｜次：支援1枠目（Codex GPT-6.2 Sol／High）
  - 候補3 `87ed761861858400226f611f612a3a0eb9b7abd3`｜担当：支援1枠目（Codex GPT-6.2 Sol／High）差分を初回実装担当（Gemini 4 Neon (Low)）が取り込み・検証｜独立レビュー R3（Astra/Medium）：PASS（必須0・任意0）｜未push両機確認 PASS（ノートPC＋自宅PC）後に origin/work/TASK-065 へ push、PR #75 作成。origin/main（`2662dcd0`、TASK-064 統合済み）との競合検出により停止。
  - 候補4 `c20c4a0cd92501149cd24af9ce03084f9ab44e43`｜担当：Gemini 4 Neon (Low)｜`origin/main`（`2662dcd0`）取り込み・`Personal-Finance-Planner.html` 正規再ビルド（416,713 bytes、SHA-256 `0443B25A181D4A182893258E2C3A454BFBAD7DF4C669E2E5D0608FB37C73124C`）｜全自動検証 PASS（37 files / 736 tests）・独立レビュー R4（Astra/Medium）PASS（必須0・任意0）・未push段階両機確認 PASS（ノートPC＋開発PC）・push済み段階両機確認 PASS（ノートPCリモート新規取得スロット＋開発PC）｜残り支援枠：4枠
- 統合・統合後確認（DEV-05）：
  - 本人統合許可（2026-12-08）に基づき、PR #75（`https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/75`）を期待 head `c20c4a0cd92501149cd24af9ce03084f9ab44e43` 拘束で `main` へマージ。
  - 統合後 `main` SHA：`39854d5f339e3d10784e7a9b1eaa2c0a6bea72a0`（`Personal-Finance-Planner.html` 416,713 bytes、SHA-256 `0443B25A181D4A182893258E2C3A454BFBAD7DF4C669E2E5D0608FB37C73124C` 一致、`verify:launcher` PASS）。
  - ノートPC（PCN-HN2402）Main 確認：`test-portable-build.mjs`（Windows 標準 Edge 158.0.4370.45 隔離プロファイル）PASS（起動・6画面・保存先分離・代表操作・`runtimeRequests=0, consoleErrors=0, pageErrors=0`）。
  - 開発PC側の Main 段階バッジ確認は運航側手配。

## 記録の照合（2026-12-10）

統合後に状態欄を実態へ合わせた追記。過去の記述はその時点の記録として残す。今回は試験・実機確認を実行していない。

- 統合：[PR #75](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/75)。候補（PR head）`c20c4a0cd92501149cd24af9ce03084f9ab44e43`、統合コミット `39854d5f339e3d10784e7a9b1eaa2c0a6bea72a0`。head と統合コミットのツリー：同一。
- 独立実装レビュー：R4（Astra／Medium）合格（本記録の候補履歴）。
- 実機：本記録のとおり（未push・push済みの両機、ノートPCの統合後確認は合格）。
- 未確認：開発PCの統合後 Main 確認。
