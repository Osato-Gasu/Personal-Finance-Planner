---
schema: 1
id: TASK-042
title: Vite 8.2系のセキュリティ保守更新
kind: chore
status: DONE
mode: strict
risk: high
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-042
touches_paths: ["package.json", "package-lock.json", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-042.md", "docs/ai/reports/TASK-042/**"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: なし。残存監査項目は別TASK候補
shared:
---

## 着手条件

- TASK-040（[PR #30](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/30)）は参照のみ。GitHub Mainと取得SHAは `f6c72c66a229f84db7afb399c7fb593f438581c8` で一致。Main上のTASK・BACKLOG、ローカル／リモート枝、worktree、開いているPR（0件）、当該Projectの実行中・待機中の作業、Governance CIの実行中・キュー（各0件）を照合。重複なし。ローカルmainや既存の作業領域は動かさず、専用の枝・worktreeに分離した。
- 移行はTASK-023とTASK-033がMainに統合済み。共通規定の最新Mainは `4e1a7a56ab61ace50f4f8a791ea95d5147d468f3`、Projectの固定参照は `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f`。両コミットのAGENTS.md・RULES.mdを照合。最新版を直接適用せず、固定参照の更新と共通ルール移行は本TASKに含めない。DEV-06・Shared claimは不使用。
- [ローカルCodexの新規開発](../PROJECT.md#ローカルcodexの新規開発)の単独方式と同節の版確認・再開／引継ぎ条件を適用。実装・修正・ローカル検証は現セッションの単一担当。元セッションを再開できないときはProject所定の書込停止、同じ経路・許可・候補系列・残り枠の照合と受領を要する。
- **独立実装レビュー必須。** package.json・lockfileと配布用単一HTMLが対象のため、進行・実装に関わっていない読み取り専用の別担当が試験済み候補SHA・tree、Viteに制限した依存差分、監査の根拠、生成・オフライン・保存回帰を判定する。判定に影響する変更は再試験・再レビューし、製品REVIEW_POLICYの回数と緩和禁止条件を維持。
- 許可: 現担当による実装・合成データだけの隔離試験、別担当の必須の読み取り専用レビュー、現担当による専用枝push・通常PR・必須ゲート後の通常マージ、統合後確認・完了記録・専用資源のみの整理。手動CIはProjectの推奨パスに該当するが必須のmerge_checkではなく、個別許可がないため起動しない。通常プロファイル・実データでの正式起動、公開・配布は対象外。

## 最新Mainとの再照合と改番

- 2026-11-29 JST、基準 `f6c72c6` でVite保守として着手し、単独経路・許可・独立レビュー条件を専用worktreeに記録した後、共通規定の直接適用を始める別TASKが [PR #31](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/31)・[PR #32](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/32) で統合された。移行側のTASK-041・リモート枝への書込みは行わない。
- Main `6eaf9da3c1ddbdb1e1f04427cd82da67e896e1f1` と移行側TASK-041がDONEであること、同一SHAのProject入口・PROJECT・BACKLOG、空いているTASK-042番号、枝・PR・確認可能な稼働を再照合。本件だけをTASK-042へ改番し、ローカル専用枝を改名。先行ローカル候補 `f8bca3e2e3cb4bc0ece8a3aaec2bcb4257541159` の履歴を保持し、Mainを取り込む。基準から6eaf9daまでの差分は規定文書と移行TASKだけで、依存・HTML・製品・試験・CIの基準は同一。再試験と独立レビューにはMain取込後の候補だけを用いる。
- 新しいProject入口は移行前に着手・経路を記録したTASKへ遡及しない。本件の改番は衝突回避で再起案ではなく、固定済みの旧ローカル規定・担当・許可・必須条件を引き継ぐ。最新共通 `4e1a7a56ab61ace50f4f8a791ea95d5147d468f3` のAGENTS.md（blob `3f9be3841150d8bea9a50468e8deabee17867a16`）とRULES.md（blob `3c6da7d8ceb0dd6ef93f608a82b5ae1722b263a5`）を再確認。固定版との差分は調査役の変更であり、単独実装、独立レビュー、許可には反映しない。

## Requirements / Acceptance

- TASK-040のVite関連advisoryを一次資料で照合し、Viteを対象の修正に必要な最小の安定8.2系に更新。基準と候補を同じNode 24・npm・Windowsで `npm ci` し、lockfile・実依存経路・監査を比較する。残件は出典と次の手を記録する。他の直接依存、別minor、一括audit fix、攻撃再現は対象外。
- 製品ソース・計算・保存仕様・試験・CI定義は不変。root HTMLに差分が出る場合はビルド由来であることを説明し、`verify:launcher` とProjectのmerge_checkを通す。
- 隔離Windowsで `npm run test:portable` を行い、オフラインの `file://` と合成データによるJSONダウンロード・復元、保存分離、取消・失敗時の保全を確認する。手動試用を実施したとは扱わない。
- 試験・独立レビューを候補の完全SHAに結び、ズレがない場合のみ通常PRからMainに統合する。統合後にMainの対象SHA・生成物・現行の確認を記録し、専用資源だけを片付ける。

## 証拠

[選定・監査比較・隔離検査](../reports/TASK-042/REPORT.md)を参照。

## 完了

- [実装PR #33](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/33) で通常マージ。試験・レビュー済み候補は `d2d0bfbe497eac254a8bf7fb0e40d9600852c599`、tree `29fe4ee3c8d3387805d088b97a04d30b7dc76ebe`。同一候補の独立実装レビュー第1回は **APPROVED**。必須指摘・緩和なし。レビュー担当は候補とリモート枝、依存閉包、一次資料・残存警告、HTML差分と検査ログを読み取り専用で照合し、再ビルド・ブラウザー・CIは起動していない。
- 任意指摘1件を採用。Vitestの残存レコードが波及だけでなく、`GHSA-82fw-gwwq-j7x9` に直接にも該当する点を報告に明記した。件数、製品・依存・生成物、候補およびレビュー判定は不変。監査の実測JSONを優先しており、既存TASKは書き換えていない。
- 実装統合Mainは `386728925de32e53e0fa543fa0672096897e29bc`。親 `6eaf9da3c1ddbdb1e1f04427cd82da67e896e1f1` と候補SHA、および候補と同一のtreeを確認した。統合SHAで `npm ci --no-audit`、Project merge_check（単体610件）、両PowerShellの統制検査・Windows Edge/Chromeの隔離portableとJSON保存・復元回帰を再実行し、すべてPASS。前後の完全SHA・tree・検査は[候補・統合後の証跡](../reports/TASK-042/integration-verification.txt)を参照。
- Vite 8.2.6、lockfile blob `dc18028fe01f0a470d69a12d01ebc46e4e96187b`。root HTMLは322,281 bytesで、Git blob `5f48d263c1f9a155ce12fb7bf6b9c50d49875b02`、SHA-256 `f15628e98439d4e591421a73d6b5c64d720064213684db3651b82582779e0182`。再生成したdistとバイト一致。統合SHAのnpm監査JSONは候補と完全一致し、13項目（高2、中11）、個別告知7件。製品ソース、保存・計算仕様、試験、CI定義、規定文書、移行側TASKは不変。
- 対象SHA `d2d0bfb`（候補）と `3867289`（統合）でProjectが求める実機確認は隔離 `file://` の合成データ試験として実施。通常プロファイルでの正式起動、本人の手動試用、実データの操作は不要で実施していない。両SHAは手動CI推奨パスに該当するが、ローカルの必須確認は完了。dispatchは別許可が必要で未実施、同一SHAのGovernance CI実行は双方0件でPASS扱いにしていない。
- この完了記録は文書だけの通常PRで同期し、別の製品更新や再dispatchは行わない。記録がMainから辿れ、製品差分がないことを確認してから、本件専用のworktree・枝・一時証跡だけを整理する。
