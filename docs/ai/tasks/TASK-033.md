---
schema: 1
id: TASK-033
title: 共通開発ルールの最新版をProjectへ反映
kind: chore
status: DONE
mode: strict
risk: high
owner: ローカルCodex（進行・委任実装は別担当）
branch: local/TASK-033
touches_paths: ["AGENTS.md", "docs/ai/PROJECT.md", "docs/ai/tasks/TASK-033.md", "docs/ai/reports/TASK-033/**"]
verification: PASS
runtime: NOT_REQUIRED
ci: NOT_NEEDED
next_action: なし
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

## 完了

- 古い参照版の維持、共通規定の直接適用、固定参照の更新とProject向けの必要最小限の反映を比較し、最後の案を採用した。上流の再開・引継ぎ、停止時の対処、簡潔な進捗報告を取り入れつつ、既存TASKの固定条件・許可・旧Shared経路を変更しないため。
- 試験済み候補 `9dcbbf596708af8592f0969d8fb2cd9f1032e7a2`（tree `d188a80a7e1731ca22f1d2e6b1c703c7e3842c28`）。共通規定2ファイルの同一コミット参照・見出しリンク、通常再開・引継ぎの可否・固定経路の境界、許可・単一書込担当・候補履歴と修正枠、保護対象の差分、`git diff --check` と作業領域のクリーン状態を確認。両PowerShell（7.7.0／5.1.22621.6133）の `validate-ai-governance.ps1`、Node.js 24.19.0／npm 11.17.0での `npm ci` とProjectのmerge_check（型・lint・書式・27ファイル603テスト・ランチャー鮮度・差分検査）はPASS。root HTMLは同一のblob `d393ba12064b8d72f7849ee27ac1969d36254537`、鮮度検査は316608 bytes。依存は変更せず、npm監査はTASK-032と同じ件数（中11・高3）を報告したが `npm ci` は成功。
- 同一候補の独立実装レビュー第1回は **APPROVED**。進行・実装に関わらない読み取り専用の担当が、上流3件の反映、固定経路と権限の保全、単一書込担当、候補系列・修正枠と適用境界を照合し、必須指摘なし。
- [実装PR #22](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/22) を通常マージし、実装統合SHAは `d739e5c278a3c3a5576b0858fd538ff1f87dbff8`。基準と試験・レビュー済み候補の2親、同一tree、差分3文書を確認した。別途の必須ゲートはなかった。旧SharedとCI、既存TASK・履歴、製品・依存は不変。
- 文書差分のため製品の手動試用・手動CIは非該当。実装統合SHAに対するActions実行は照合時点で0件。完了記録は同じ実装担当を同一セッションで通常再開して作成した。新規手順で元担当を交代する実際の引継ぎは未実測。
