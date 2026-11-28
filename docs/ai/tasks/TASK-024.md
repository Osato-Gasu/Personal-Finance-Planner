---
schema: 1
id: TASK-024
title: 開発記録の検査で現行TASKと旧TASKを区別する
kind: fix
status: DONE
mode: strict
risk: normal
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-024
touches_paths: ["tools/validate-ai-governance.ps1", "tools/test-task-formats.ps1", "docs/ai/tasks/TASK-024.md", "docs/ai/reports/TASK-024/**"]
verification: PASS
runtime: NOT_REQUIRED
ci: FAIL
next_action: なし。局所検査は合格、非必須CIの既存overlay失敗は別件
shared:
---

## 着手条件

- 独立実装レビューは必須。開発記録を受理・拒否する検査のため、実装に関与しない読み取り専用担当が試験済み候補SHAの形式判別、現行形式の異常系、旧形式の検査維持、変更範囲を確認する。
- TASK-023で導入した PROJECT.md の新規ローカル経路を使う。本人の明示指定により実装・修正とローカル検証は同一担当・セッションで単独実行する。Shared claimや既存TASKの開始は行わない。
- 基準Mainは `ebc5180938365172e7c9ed9dd0ad030fc9128bd0`。リモートMainとfetch後のSHAが一致。作業ツリーはクリーン。ローカル・リモート枝、worktree、正本の採番（末尾023）、PR一覧（未統合なし）を照合した。TASK-022は未着手の別仕様であり、本件はその旧HTML退役・CI変更を取り込まない。
- 参照版は `Osato-Gasu/ai-dev-workflow` のMain `ed43e24f4381e0fa345ef65d799c033481c9fb2d`。同じGitコミットの AGENTS.md・RULES.md を照合し、PROJECT.mdの固定参照版と一致した。Codexに共通規定を直接適用せず、DEV-06の予約は対象外。
- 本人の依頼により単独担当の実装・修正・試験・隔離検証、作業枝push、PR作成、必須ゲート後のMain統合、統合後確認、専有資源の片付け・完了記録を許可。独立レビュー担当は読取専用。手動CI・公開・本番データ・OS設定変更は禁止。

## Requirements

- 現行形式は正本とひな形の `schema: 1`、`id`、ファイル名、列挙型や必須キーを確認し、旧形式を要求しない。旧形式はTASK-020を含め従来の必須項目、状態、参照、整合検査を維持する。形式はキーで判別し、未知・混在、欠落・重複、ID不一致を拒否する。

## Acceptance

- Windows PowerShell 5.1・PowerShell 7の隔離環境で、両形式の正常・異常と既存の旧形式負例を確認する。現行正本021/022/023の誤診断だけが消え、後続の別理由の既存FAILは基準と分けて記録する。
- 差分・規定のローカル検査・独立レビュー・自動CI到達点を証拠に残す。必須ゲート未達では統合しない。統合後はMainのSHAで対象を再検証しroot HTMLの無変更を確認する。製品実機は対象外。

## 対象外

TASK-021/022/023正本、旧HTML・overlay・SharedSync等の既存問題、製品・計算・保存・root HTML・旧Shared資料・CI設定・GitHub保護。既存検査を無効にしない。

## 完了

実装は [PR #3](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/3) でMain `791623a7b75f3f25b683efbcbfffaf271454d1c0` へ統合した。両PowerShellで局所修正の合格と基準由来のFAILを分離し、読み取り専用の独立再レビューを受けた。[検証・統合記録](../reports/TASK-024/REPORT.md) に候補SHA、試験、CI、後確認と片付けを記録した。
