---
schema: 1
id: TASK-045
title: source-map-js のビルド時依存を 1.2.2 に更新
kind: chore
status: DONE
mode: strict
risk: high
owner: ローカルCodex（初回実装・進行）
branch: local/TASK-045
touches_paths: ["package-lock.json", "docs/ai/tasks/TASK-045.md", "docs/ai/reports/TASK-045/**"]
verification: PASS
runtime: PASS
ci: PASS
next_action: なし
shared:
---

## 着手と受入

- 独立実装レビュー必須。試験済み同一SHAに結び付けて、修正告知、依存差分の限定、配布HTML、オフライン保存の回帰を判定する。製品・ビルド仕様を変えないため設計レビュー不要。
- 基準 `e6bf0713ca018dfc6ac2da527c644c5a59a62d61` と同じSHAのProject入口・PROJECT・BACKLOG・TASK、取得・リモートMain、ローカル／リモート作業枝、worktree、PR、稼働中の実行を確認。先行する同作業なし。TASK-042〜044と元のローカルMainは動かさない。
- [新規開発](../PROJECT.md#新規開発ai-dev-workflow)を適用。共通規定は同一コミット `c5699c5d3696a6362ab7516bbfa1fbb3be5b45b6` の AGENTS.md（blob `1773bdc511ca8c2dcd676657545847ff8692e103`）と RULES.md（blob `897b1690b76c3e433521c4f4e69dd0b85912d036`）。DEV-01/03に従い初回実装担当が候補管理・試験を担う。再開時は既存の候補SHA・証拠・担当・権限と単一書込みを確認し、対象内の不具合確定時のみ同担当の自力修正1回と所定の支援順を適用する。CodexのためDEV-06は非該当。経路選定は委ねられていないためDEV-07も非該当。
- 許可は現担当によるlockfile更新・必要な対象内修正・合成データによる隔離試験、別担当の隔離実機試験と読み取り専用レビュー、現担当の専用枝push・通常PR・必須ゲート通過後のMain統合、対象の実装統合SHAの手動CI最大1回・記録PRと統合・専用資源の片付け。それぞれ別の必須承認があれば従う。公開、実データ、通常プロファイル、OS設定変更、他の依存更新、全体audit fix、攻撃再現は範囲外。
- PostCSSの既存の許容範囲のまま対象の解決だけを `1.2.2` とし、クリーンインストールと監査で根拠を比較する。Project merge_check、基準と同一バイトのroot HTML、Windows隔離Edge／Chromeの `file://` 合成JSON保存／復元を確認。試験・レビュー済み候補と統合treeが一致した状態で、実装統合SHAと入力・実行head・checkoutを照合し、両PowerShell、Node、root HTML、最後のportableを判定する。

## 結果

- 候補 `3e6da427c27956e7ebe3e7a2ab3459a73458be0e` の製品差分はlockfileの1エントリ・3フィールドのみ。Project merge_checkと隔離Edge／ChromeはPASS。特定の告知は解消、新しい告知なし。監査残存12項目（高1／中11）。
- 独立実装レビュー第1回（読み取り専用 GPT-6.2 Astra／Medium）は試験済みSHA `3e6da427c27956e7ebe3e7a2ab3459a73458be0e`／tree `75d586ec50041337ac0f2ae4ff4ab3a733a71230` に **APPROVED**。候補・依存／告知・HTML・Edge／Chromeの保存済み証拠を独立照合。必須指摘・緩和なし。再ビルド・ブラウザー再実行・CIはレビューでは行わず、自力修正・修正支援枠は未消化。
- 実装統合 [PR #38](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/38)の `0640ee46266f1e781955e683f337979104449778`。[手動CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46269303385)は対象SHAで1回、PASS。入力・実行head・checkout一致。両PowerShell、Node、root HTMLと最後のportableはPASS。FAIL・未到達なし。TASK-001候補境界は非該当。
- [検証・統合・監査の証拠](../reports/TASK-045/REPORT.md)。
