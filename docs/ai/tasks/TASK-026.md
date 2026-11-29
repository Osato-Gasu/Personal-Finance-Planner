---
schema: 1
id: TASK-026
title: 統制契約で正規のShared固定版を誤って拒否しない
kind: fix
status: DONE
mode: strict
risk: normal
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-026
touches_paths: ["tools/test-governance-contract.ps1", "docs/ai/tasks/TASK-026.md", "docs/ai/reports/TASK-026/**"]
verification: PASS
runtime: NOT_REQUIRED
ci: NOT_REQUESTED
next_action: なし。対象検査は合格し、Shared2 bootstrapとSharedSyncの別障害は既存のまま
shared:
---

## 着手条件

- 基準Mainは `8111a8818bd9652c285dddd273d770705bb73695`。GitHub Mainとfetch後のSHAが一致。クリーンな作業領域、worktree、ローカル・リモート枝、PR、TASK・履歴BACKLOGを照合した。採番末尾は025、未統合PR・進行中の重複はない。TASK-022の完了報告にある既知FAILを、新規ローカルTASKとして扱う。
- PROJECT.mdの新規ローカル経路を使用。共通規定は固定参照 `ed43e24f4381e0fa345ef65d799c033481c9fb2d` と参照先最新Main `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` のAGENTS.md・RULES.mdを照合。最新Mainは調査参照のみ。共通規定の直接適用、参照版変更、DEV-06予約、旧Shared claimは行わない。
- 本人指定の単独方式。同一ローカルCodexセッションが着手・手配、実装・修正・検証、作業枝push、通常PR作成、必須確認後のMain統合、統合後の確認、証拠保存と専有資源の片付けを行う。これらは本人から明示許可済み。
- 独立実装レビューは必須。統制試験の合否条件を変更するため、進行・実装に関わらない読み取り専用の別担当が試験済み候補SHAで正常例・拒否例、変更範囲、固定版不変を確認する。判定に影響する修正があれば試験とレビューをやり直す。

## Requirements

- `tools/test-governance-contract.ps1` の `supported future Shared lock shape is present` を正規の `validate-ai-governance.ps1` と同じ判定にする。正規lock `4.0.0-rc.2` の誤検知だけを解消し、版やSHAの判定を二重管理しない。
- 固定lock、正規バリデータ、旧TASK・旧保持、CI設定・保護、製品とroot HTML、既知の別障害は変更しない。試験削除・スキップ、CI起動、Cloud、公開、本番データ・OS設定変更、Main直pushは対象外。

## Acceptance

- Windows PowerShell 5.1／PowerShell 7で基準を再現し、両方で現行lockと従来の正規版を受理、誤リポジトリ・旧スキーマ・不正な版表記・ゼロ／不正SHAを拒否することを専用試験と既存の統制契約で確認。後段に別の失敗があれば基準と候補を比較して分離する。
- 候補SHAに対するPROJECTのmerge_checkと独立レビューを揃え、通常PRで統合。統合後はMainで対象検査とroot HTMLの不変を確認し、証拠と完了記録を保存する。保存後は自分の一時資源のみ片付ける。
- `最新版`・`レビュー候補`・`Main` の製品実機試用はすべて対象外。統制試験のみの変更で製品差分がないため。手動CIは実行せず、CI PASSとは記録しない。

## 完了

試験済み候補 `90a5e987e1da978e52fa3a64c857f1dd5ffa7c07` は読み取り専用の独立実装レビューでPASS。[PR #9](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/9) でMain `331fdfdb3d74c5c338dab8dec2c950beedec7a70` に統合した。統合SHAでも両PowerShellで対象契約31件が通過し、root HTMLと固定版の不変を確認した。[検証・統合記録](../reports/TASK-026/REPORT.md) に正常例、拒否例、既存FAIL、ローカル検証と統合後の証拠を保存した。製品実機は対象外、CIは未実行。
