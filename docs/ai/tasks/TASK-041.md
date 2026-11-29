---
schema: 1
id: TASK-041
title: Vite 8.2系のセキュリティ保守更新
kind: chore
status: REVIEW
mode: strict
risk: high
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-041
touches_paths: ["package.json", "package-lock.json", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-041.md", "docs/ai/reports/TASK-041/**"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: 試験済み候補の独立実装レビューとMain統合
shared:
---

## 着手条件

- TASK-040（[PR #30](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/30)）は参照のみ。GitHub Mainと取得SHAは `f6c72c66a229f84db7afb399c7fb593f438581c8` で一致。Main上のTASK・BACKLOG、ローカル／リモート枝、worktree、開いているPR（0件）、当該Projectの実行中・待機中の作業、Governance CIの実行中・キュー（各0件）を照合。重複なし。ローカルmainや既存の作業領域は動かさず、専用の枝・worktreeに分離した。
- 移行はTASK-023とTASK-033がMainに統合済み。共通規定の最新Mainは `4e1a7a56ab61ace50f4f8a791ea95d5147d468f3`、Projectの固定参照は `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f`。両コミットのAGENTS.md・RULES.mdを照合。最新版を直接適用せず、固定参照の更新と共通ルール移行は本TASKに含めない。DEV-06・Shared claimは不使用。
- [ローカルCodexの新規開発](../PROJECT.md#ローカルcodexの新規開発)の単独方式と同節の版確認・再開／引継ぎ条件を適用。実装・修正・ローカル検証は現セッションの単一担当。元セッションを再開できないときはProject所定の書込停止、同じ経路・許可・候補系列・残り枠の照合と受領を要する。
- **独立実装レビュー必須。** package.json・lockfileと配布用単一HTMLが対象のため、進行・実装に関わっていない読み取り専用の別担当が試験済み候補SHA・tree、Viteに制限した依存差分、監査の根拠、生成・オフライン・保存回帰を判定する。判定に影響する変更は再試験・再レビューし、製品REVIEW_POLICYの回数と緩和禁止条件を維持。
- 許可: 現担当による実装・合成データだけの隔離試験、別担当の必須の読み取り専用レビュー、現担当による専用枝push・通常PR・必須ゲート後の通常マージ、統合後確認・完了記録・専用資源のみの整理。手動CIはProjectの推奨パスに該当するが必須のmerge_checkではなく、個別許可がないため起動しない。通常プロファイル・実データでの正式起動、公開・配布は対象外。

## Requirements / Acceptance

- TASK-040のVite関連advisoryを一次資料で照合し、Viteを対象の修正に必要な最小の安定8.2系に更新。基準と候補を同じNode 24・npm・Windowsで `npm ci` し、lockfile・実依存経路・監査を比較する。残件は出典と次の手を記録する。他の直接依存、別minor、一括audit fix、攻撃再現は対象外。
- 製品ソース・計算・保存仕様・試験・CI定義は不変。root HTMLに差分が出る場合はビルド由来であることを説明し、`verify:launcher` とProjectのmerge_checkを通す。
- 隔離Windowsで `npm run test:portable` を行い、オフラインの `file://` と合成データによるJSONダウンロード・復元、保存分離、取消・失敗時の保全を確認する。手動試用を実施したとは扱わない。
- 試験・独立レビューを候補の完全SHAに結び、ズレがない場合のみ通常PRからMainに統合する。統合後にMainの対象SHA・生成物・現行の確認を記録し、専用資源だけを片付ける。

## 証拠

[選定・監査比較・隔離検査](../reports/TASK-041/REPORT.md)を参照。
