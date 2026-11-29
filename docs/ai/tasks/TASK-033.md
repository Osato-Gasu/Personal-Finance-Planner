---
schema: 1
id: TASK-033
title: 共通開発ルールの最新版をProjectへ反映
kind: chore
status: REVIEW
mode: strict
risk: high
owner: ローカルCodex（進行・委任実装は別担当）
branch: local/TASK-033
touches_paths: ["AGENTS.md", "docs/ai/PROJECT.md", "docs/ai/tasks/TASK-033.md", "docs/ai/reports/TASK-033/**"]
verification: NOT_RUN
runtime: NOT_REQUIRED
ci: NOT_NEEDED
next_action: 同一候補の検証と独立実装レビューを行い、通常PRで統合
shared:
---

## 着手条件

- GitHubの最新Mainと取得SHAは `de5c3ac0d03d148d684383afa322b33a4c665592` で一致。進行役がAGENTS・PROJECT・TASK・BACKLOG、作業状態、worktree、ローカル／リモート枝、PRを確認し、重複する作業なし。既存TASKは変更しない。
- 本TASKは改定前の[ローカルCodexの新規開発](../PROJECT.md#ローカルcodexの新規開発)を適用し、共通規定の参照版は `ed43e24f4381e0fa345ef65d799c033481c9fb2d` のまま。進行役と別のローカルCodex実装担当による委任で、候補の書込みとローカル検証は実装担当のみ。実装担当のセッション識別情報は非公開の実行記録に残す。
- ユーザーは更新の実装、ローカル実装担当の起動・必要な同一担当の再開と検証、および必須ゲート後の専用枝push・通常PR・Main統合までを許可。GitHubへの書込みと統合は進行役のみ。直push・強制push、公開、実データの操作、旧Shared claimや同期、DEV-06予約、Cloud、手動CIの起動は対象外。
- **独立実装レビュー必須。** 操作権限・再開／引継ぎ・適用版の境界に関わるため、進行・実装に関わっていない読み取り専用の別担当が、試験済み候補SHAと検証、上流との差分、固定済みの経路・権限・必須ゲートの保全を確認する。判定に影響する変更は再検証・再レビューする。

## Requirements

- 共通規定の最新Main `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` の同一コミットにあるAGENTS.md（blob `3f9be3841150d8bea9a50468e8deabee17867a16`）とRULES.md（blob `c419e345f0fcb1b4712f821ec28b378c79fb8ecd`）へProjectの参照を更新する。変更点は [上流差分](https://github.com/Osato-Gasu/ai-dev-workflow/compare/ed43e24f4381e0fa345ef65d799c033481c9fb2d...02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f) の #20・#21・#22。共通規定の直接適用・複製は行わない。
- TASKの記録から再開できるようにし、新規ローカル経路では固定条件と許可を守る場合に限って、元セッションが再開できないときの安全な引継ぎを定める。既存の固定／着手済み／経路記録済みTASKと合意済みのflow・例外は移行しない。
- 固定条件と矛盾しない最新運用の区切りでの確認と取込み、許可内での原因切り分け・再開、通常進捗やレビュー待ちの簡潔な平文報告を反映する。操作権限・レビュー種別や必須ゲートを変更しない。

## Acceptance

- 参照両ファイルの同一コミットとリンク、固定／新規の適用境界、許可と単一書込担当、保護対象の同一性と作業領域のクリーン状態を試験済み候補SHAで確認する。
- 両PowerShellの統制バリデータ、Node.js 24の `npm ci` とProjectのmerge_checkがPASSし、独立レビューで同じ候補SHAが通過した場合に限り通常PRから統合する。既存TASKと履歴、Shared固定版／複製、CI、製品、依存、root HTMLは不変とする。
- 文書差分のため製品の手動試用と手動CIは非該当。実際の別セッションへの引継ぎを試験したとはみなさない。
