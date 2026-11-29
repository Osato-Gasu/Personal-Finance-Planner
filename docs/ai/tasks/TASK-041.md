---
schema: 1
id: TASK-041
title: 新規開発への共通規定の直接適用
kind: chore
status: REVIEW
mode: strict
risk: high
owner: ローカル進行役（実装は別担当）
branch: local/TASK-041
touches_paths: ["AGENTS.md", "CLAUDE.md", "docs/ai/PROJECT.md", "docs/ai/tasks/TASK-041.md"]
verification: NOT_RUN
runtime: NOT_REQUIRED
ci: NOT_NEEDED
next_action: 試験と独立実装レビューの判定を候補SHAに結び付けてから通常PRとMain統合を判断する
shared:
---

## 着手と適用経路

- 基準は GitHub Main `f6c72c66a229f84db7afb399c7fb593f438581c8`。専用の作業領域・枝 `local/TASK-041` を用い、同番号のTASK・リモート枝、開いているPRが存在しないことを照合した。TASK-033は共通規定の参照の更新のみで完了しており、今回の直接適用とは別。
- この移行自体は基準Mainの [ローカルCodexの経路](../PROJECT.md#ローカルcodexの新規開発) の委任で進める。適用中の共通規定の固定参照は `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` のまま。新経路はMain統合後の新規対象から適用し、このTASK・既存TASKへ遡及しない。
- 設計・候補照合時に `Osato-Gasu/ai-dev-workflow` の最新 Main `4e1a7a56ab61ace50f4f8a791ea95d5147d468f3` と、それと同一コミットの [AGENTS.md](https://github.com/Osato-Gasu/ai-dev-workflow/blob/4e1a7a56ab61ace50f4f8a791ea95d5147d468f3/AGENTS.md)（blob `3f9be3841150d8bea9a50468e8deabee17867a16`）、[RULES.md](https://github.com/Osato-Gasu/ai-dev-workflow/blob/4e1a7a56ab61ace50f4f8a791ea95d5147d468f3/RULES.md)（blob `3c6da7d8ceb0dd6ef93f608a82b5ae1722b263a5`）を確認。この読取版は今後の新規作業を固定するものではない。
- 本人は、この移行の実装と専用の作業領域での検証、並びに所定のゲートを満たした場合の専用作業枝へのpush・通常PR・Main統合までを許可した。実装担当は文書のローカル候補までを書き込み、push・PR・統合は進行役が担当する。この許可は別TASK、自動起動や無断の再開・環境切替、直pushや強制pushには及ばない。

## Requirements

- Main統合後、適用経路を未記録で他作業と重複しない新規作業と、固定・着手・経路確定前のDRAFTに、最新の共通規定の同一Main SHAの両文書を直接適用する。経路を判別できないか両文書を取得できない場合、変更せず読み取りに限る。旧Sharedに戻さない。
- 固定済み・着手済み・経路記録済みのTASKや合意済み例外は、適用版・担当・許可・必須条件を維持する。移行前の旧ローカル経路、Sharedの固定・複製・明示的な読み方を残す。Claude Codeでは旧Shared文書の無条件の自動読込だけを廃止する。
- Project固有の試験・Windowsの `file://` 実機条件・本人操作・非公開範囲と、既存のCI条件・製品不変条件は維持する。製品・依存・配布HTML・既存TASK・CI・実データ・外部公開・手動CI・別の枝や作業領域は変更しない。旧Shared claimは実行しない。

## Acceptance

- 最新の同一SHA両文書、初回着手とDRAFT、固定された旧ローカル／Sharedの再開、記録済み新経路、経路未確認・取得不成立、各権限を起点に文書の分岐を照合する。既存の規定・TASK・Shared固定版と製品の保護対象が不変であることを差分で確認する。
- 両PowerShellの `tools/validate-ai-governance.ps1`、Projectの `merge_check`、`git diff --check` の結果を候補SHAに結び付ける。文書のみのため製品の手動試用・実データ操作・手動CIは非該当。起動や引継ぎを文書で照合しても、実測とはみなさない。
- **独立実装レビュー必須。** 適用経路、自動読込、各操作の許可と停止境界が変わるため。進行・実装・修正に関わっていない読み取り専用の担当に、試験済み候補SHAと証拠を渡し、旧経路・固定条件の非遡及、Projectゲートと権限の不変、入口の参照・読取境界を確認する。判定に影響する変更は再検証・再レビューに戻す。

## 現在地

- 文書のローカル候補。必要な試験・独立実装レビュー・push・PR・Main統合・統合後の照合は別工程であり、この候補では未完了。
