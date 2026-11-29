---
schema: 1
id: TASK-047
title: brace-expansion の lockfile 解決を 5.0.12 に限定更新
kind: chore
status: DONE
mode: strict
risk: high
owner: ローカルCodex（初回実装・進行）
branch: local/TASK-047
touches_paths: ["package-lock.json", "docs/ai/tasks/TASK-047.md", "docs/ai/reports/TASK-047/**"]
verification: PASS
runtime: PASS
ci: PASS
next_action: なし
shared:
---

## 着手と受入

- 独立実装レビューは必須。lint の判定経路に入る開発依存の変更のため、試験済み SHA に対して lockfile の限定差分、監査 ID の解消、lint 設定・検出と配布物の不変を独立確認する。設計レビューは非該当。対象外依存が必要なら範囲を広げず停止する。
- GitHub Main と取得基準はともに c6d821259bff65152a8e8272804bfed08ab95e7e。旧ローカル AGENTS.md と Main の実体の差を確認し、Main の AGENTS.md・PROJECT.md・TASK・BACKLOG を採用。枝・worktree・PR・稼働を照合し、重複なし。元の Main と既存枝は動かさない。
- 共通 main c5699c5d3696a6362ab7516bbfa1fbb3be5b45b6 の AGENTS.md（1773bdc511ca8c2dcd676657545847ff8692e103）と RULES.md（897b1690b76c3e433521c4f4e69dd0b85912d036）を同一 SHA で実読。DEV-01/03 に従い現セッションが候補・試験を担当。適用経路・版・担当・証拠・許可、単一書込みと残り枠を再開時に照合する。対象内の不具合確定時のみ同担当で自力修正1回、その後は所定の支援順。DEV-06はCodexのため、DEV-07は経路選定を委ねられていないため非該当。
- 本人の依頼により、現担当の限定実装・対象内修正、合成データの隔離試験、別担当の隔離試験・読み取り専用レビュー、現担当の専用枝push・通常PR・合格後のMain統合・統合後確認、対象SHAの手動CI最大1回、完了記録と専用資源の片付けを許可済み。外部公開・実データ・OS設定変更は対象外。
- minimatch 10.2.6 の既存 ^5.0.8 の範囲内で brace-expansion の lockfile エントリのみ 5.0.9 → 5.0.12。基準と候補の実依存木と監査を比較し、GHSA-6j4f-fj2g-mc7p、GHSA-qhr7-859c-m2p7、GHSA-q2hr-2g5m-vwhr の解消と新規告知なしを確認。minimatch 自身の警告は別記。package.json、他依存、製品、CI、固定試験は不変。audit fix、攻撃再現、一括更新なし。
- merge_check 全件、lint の既存設定と検出、通常試験28ファイル610件、root HTML の鮮度・基準と再生成のバイト一致、隔離 Edge・Chrome の file:// 合成JSON実保存・復元を確認。配布物・挙動不変なら通常3バッジと本人試用は非該当。実装統合SHAで適格既存実行がなければ1回だけ dispatch。入力・実行head・checkoutの一致および最後のEdge portableまで確認し、記録統合だけでは再dispatchしない。

## 判定と完了

- 候補 93789a429c47a4d07589e8a8539a8d8b3c2d6200（tree 7c144beea00006454c60f995bcf03592722bf4da）｜初回実装担当｜基準・候補の merge_check 全6件と28ファイル610件、対象監査ID3件の解消・新規0、lint対象82件と診断・設定、root HTMLの鮮度とバイト一致、隔離Edge・Chromeで合格｜修正・支援未消化。minimatch自身のGHSA-g3hv-75wg-m249は対象外で残存。
- 読み取り専用の独立実装レビュー第1回は、同一SHAに対してAPPROVED。必須指摘・緩和なし。設計レビュー、通常3バッジ、本人試用は非該当。
- [実装PR #42](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/42) を通常マージ。統合 5fb00c33c5747c4bd7d79b6332f33fb98e697227 は試験済み候補と同一tree。候補からの差分0。
- [手動CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46273916917) は適格な既存実行0件の確認後に1回だけ起動し、入力・実行head・checkoutはいずれも上記実装統合SHA。最後のEdge portableまでPASS。TASK-001専用工程のみ非該当。FAIL・未実施の必須工程なし。文書のみの記録統合で再dispatchしない。
- [試験・監査・レビュー・CIの証拠](../reports/TASK-047/REPORT.md)。
