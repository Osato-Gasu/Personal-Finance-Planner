---
schema: 1
id: TASK-044
title: 現行入口の明示 LocalBootstrap 検査を修正
kind: chore
status: DONE
mode: strict
risk: high
owner: ローカルCodex（初回実装・進行）
branch: local/TASK-044
touches_paths: ["tools/test-shared2-bootstrap-smoke.ps1", "tools/test-local-bootstrap-contract.ps1", "tools/test-shared-sync-contract.ps1", "tools/test-shared-sync-step-exit.ps1", "tools/fixtures/shared-sync-pre-migration/**", "docs/ai/tasks/TASK-044.md", "docs/ai/reports/TASK-044/**"]
verification: PASS
runtime: NOT_REQUIRED
ci: PASS
next_action: なし
shared:
---

## 着手

- 基準Main `57cd117e2ddffb257223400f8fb6e02271d3b23b` はリモートと取得済みSHAが一致。TASK-041〜043・BACKLOG・ローカルとリモートの枝・worktree・開いているPR（0）・実行中／キューのActions（各0）を照合し、同一の後継は確認されなかった。元のローカルmainは動かさない。
- [新規開発](../PROJECT.md#新規開発ai-dev-workflow)として共通規定を直接適用。読取・適用版は `c5699c5d3696a6362ab7516bbfa1fbb3be5b45b6` の AGENTS.md（blob `1773bdc511ca8c2dcd676657545847ff8692e103`）と RULES.md（blob `897b1690b76c3e433521c4f4e69dd0b85912d036`）。DEV-03の初回担当が実装と試験を担い、必要なら同担当の自力修正1回、以降は所定の支援順。再開・引継ぎはDEV-01/03に従う。CodexのためDEV-06は非該当。DEV-07は経路選定を任された依頼ではないため非該当。
- **独立実装レビュー必須、設計レビュー不要。** CI入口の分離、拒否の維持、迂回がないことを、実装・進行とは別の読み取り専用 Codex GPT-6.2 Astra／Medium が試験済みSHAと証拠で判定する。判定に影響する変更は再試験・再レビュー。
- ユーザー許可は現担当の対象内実装・隔離試験、必須レビューの起動、専用枝push・通常PR、必須ゲート通過後のMain統合、実装統合SHAで既存手動CI最大1回、記録の作成・通常PR・統合と確認、専用資源の片付け。公開・通常環境・実データ・OS設定・既存枝削除・別の依存更新は対象外。旧Shared claimは行わない。

## 合格条件

- TASK-043のエラーを基準の両Windows PowerShellホストで再現。候補では明示的な `-LocalBootstrap` がTASK-041で承認済みの新規・固定済み・旧Sharedの入口を分けて検査し、Projectと製品の正本、不変条件と正規バリデータを維持。新旧混同・誤参照・欠落は隔離コピーで拒否する。
- 無引数の旧経路、環境照合、RC拒否、固定lock、adapter、apply、CI定義とSHAガードを変更しない。両PSでSharedSync隔離契約59件と親stepの正負終了コード、Project merge_check、root HTML鮮度および基準とのバイト一致を確認する。
- 同一試験済み候補を独立レビューし、専用枝push・通常PR・必須ゲート後に統合ツリーを照合。実装統合SHAとMainが一致した状態で適格な既存実行を優先し、なければ完全 `candidate_sha` で手動CIを最大1回。入力・実行head・checkout、両PS・Node・HTML・Edge file:// portableを確認。FAIL・未到達・非該当を区別し、範囲拡張・再実行・未確認のDONE扱いをしない。
- 差分は統制試験と記録のみ。起動して確認すべき製品変更がなく、製品の手動バッジ起動・本人試用は非該当。CIのEdge検査を手動起動で代用しない。TASK-041〜043の記録は不変。

## 証拠

[候補・独立レビュー・統合・CIの検証記録](../reports/TASK-044/REPORT.md)

## 完了

- 同一の試験・独立再レビュー済み候補 `b460f564d6879744bd385364d7a6d0913a81fa65` を[通常PR #36](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/36) でMainに統合。統合SHA `9bea892dd0b028b940dc9b8234dab00b13316300` と候補のtreeは一致。
- 上記の実装統合SHAで[手動CIを1回](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46267338150) 実行し **PASS**。入力・実行head・checkout一致。両PS、Node、root HTML、最後のEdge `file://` を確認。TASK-001候補境界のみ非該当。
