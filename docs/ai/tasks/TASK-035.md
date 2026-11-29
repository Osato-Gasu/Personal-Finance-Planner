---
schema: 1
id: TASK-035
title: 元セッションを開けない場合のローカル引継ぎ実測
kind: chore
status: DONE
mode: direct
risk: low
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-035
touches_paths: ["docs/ai/tasks/TASK-035.md", "docs/ai/reports/TASK-035/**"]
verification: PASS
runtime: NOT_REQUIRED
ci: NOT_NEEDED
next_action: なし
shared:
---

## 着手条件

- [ローカルCodexの新規開発](../PROJECT.md#ローカルcodexの新規開発)の単独方式と、[版の確認と再開・引継ぎ](../PROJECT.md#版の確認と再開引継ぎ)を着手時に適用。基準Mainは `abfc5b0b99575a9fd1071cdd51e850ee205e950b`。共通参照は `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` のAGENTS.mdとRULES.md。直接適用せず参照のみ。
- TASK、作業領域、ローカル／リモート枝、PR、確認できるローカル稼働と基準SHAを照合。npm監査と競合しないよう直後の番号を避け、TASK-035と専用作業領域を選択。[TASK-033](TASK-033.md) は参照のみ。
- **独立実装レビュー不要。** 現行手順の実測記録だけを追加し、規定・検査・操作権限・適用経路・ツール・製品は変更しない。変更が必要なら別案とし、レビュー要否を整理する。
- ユーザーは進行兼単独担当に、練習セッションの起動・終了・引継ぎ、隔離検証、TASKと報告の作成、専用枝push・通常PR・Main統合、統合後の確認、完了記録と専用資源の片付けを許可。練習担当の書込みは隔離内のみ。実TASK移管、既存担当停止・保持解除、直push・強制push、旧Shared／Cloud、CI起動、公開、実データとOS・GitHub設定の変更は対象外。

## Acceptance

- 元担当が候補と引継ぎ事項を記録して終了し、その停止を確認。実障害ではなく元セッションを参照しない試験とする。
- 別のローカルセッションがTASK番号と記録から照合し、受領後に許可された検証を一度実行。同じ候補系列を維持する。停止未確認・候補SHA不一致・許可未確認は練習データだけで読み取り停止を確認。
- 確認範囲と未確認を記録し、文書リンク・差分・保護対象を確認して通常PRで統合。Mainから辿れることを確認する。

## 検証結果

- [実測記録](../reports/TASK-035/REPORT.md)に試験条件・正常系・負例・選択理由・未確認を記録。別のローカルセッションが受領後に指定検証を1回実行してPASS。候補系列と残り枠は不変。停止・SHA・許可の負例はすべて読み取りで停止した。
- セッションIDと実行イベントは非公開で保存。実障害の再現や旧経路の移管を合格に含めない。

## 完了

- 文書候補 `0ea1d360af0002ed34169d1c2e1f71397e98e6d9` を [通常PR #24](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/24) で統合。Mainの統合SHA `50ca2e5449746f02b9084a7a73cba8a486aa9ba6` から本TASK、実測記録、Projectの根拠見出しを辿れることを確認した。
- 差分は本TASKと実測記録だけ。リンク・`git diff --check`・統制バリデータがPASS。既存TASK・規定・製品・依存・CI・root HTMLに差分なし。製品起動・手動CIは非該当。
