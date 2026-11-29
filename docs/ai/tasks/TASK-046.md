---
schema: 1
id: TASK-046
title: Vitest の lockfile 解決を 4.1.12 に限定更新
kind: chore
status: DONE
mode: strict
risk: high
owner: ローカルCodex（初回実装・進行）
branch: local/TASK-046
touches_paths: ["package-lock.json", "docs/ai/tasks/TASK-046.md", "docs/ai/reports/TASK-046/**"]
verification: PASS
runtime: PASS
ci: PASS
next_action: なし
shared:
---

## 着手と受入

- 独立実装レビュー：要。実装・進行に関わらない GPT-6.2 Astra／Medium が、試験済みSHAで依存差分の最小性、対象2告知、検出・mock・合否の同一性、HTML非混入を確認する。開発依存が試験とCI判定に影響し得る。設計変更なし。範囲が広がれば停止し再判定する。
- 基準は取得・リモートMainとも `4a0f455d7b16df2ae8f074cfccc9e42d59b802d6`。同SHAのAGENTS／PROJECT・TASK・BACKLOG、ローカルとリモートの枝・worktree、PR・稼働状況を照合。重複なし。TASK-042〜045は参照専用。元のローカルMainは動かさない。
- Project「新規開発（ai-dev-workflow）」を適用。共通main `c5699c5d3696a6362ab7516bbfa1fbb3be5b45b6` の AGENTS.md と RULES.md を同一コミットで読取。DEV-01/03に従い初回実装担当が候補・試験を担い、規定の別実行で隔離実機確認と独立レビューを手配。再開は既存の候補・証拠・担当・許可と単一書込みを照合する。対象内不具合が確定した場合のみ自力修正1回、その後は所定の支援順。DEV-06はCodexのため、DEV-07は経路選定を委ねられていないため非該当。
- 依頼により現担当の限定実装・修正、自動試験、別担当の隔離実機と独立レビュー、現担当の専用枝push・通常PR・条件合格後のMain統合、統合後確認、手動CI、記録・所有確認済み専用資源の片付けを許可済み。公開・実データ・通常環境・OS設定は対象外。
- package.json の ^4.1.10 を維持し、Vitestと同版必須の関連パッケージのみ4.1.12。GHSA-82fw-gwwq-j7x9／GHSA-qxg6-89mg-rqv8 の解消をクリーン導入後の実依存と監査でID別に照合。許可外依存更新・新しい対象告知が残れば統合しない。overrides、audit fix、攻撃再現、試験緩和なし。
- 通常試験の検出ファイル・件数・mock・結果の不変、Project merge_check 全件、root HTMLの基準・再生成とのバイト一致、Windows隔離Edge／Chromeの file:// 代表操作・合成JSON実保存／復元、実行時通信・ページ・コンソールエラー各0。バッジの手動確認は配布物と動作不変の場合に非該当。製品・固定試験・CI定義は不変。
- 実装統合SHAでのみ適格な既存CIを照合し、なければ最大1回起動。candidate_sha・実行head・checkoutの一致、最後のEdge portableまで確認。FAILはDONEにせず、記録だけの統合で再起動しない。

## 確認済み候補と実装統合

- 候補 `60359323442c10d4e35e7bb712570e1fa432f4c8`／tree `6623c41121de73410bbc463267c735ff205e1de9`。通常試験は基準・候補とも28ファイル610件全件合格、検出名・結果・mock利用7ファイルも不変。対象の2告知はID別に解消、既存の対象外10監査行は不変。配布HTMLは両基準・再生成と同一バイト、Windows隔離Edge／Chromeの `file://` 合成JSON保存・復元と各ゼロ条件を確認。
- 第1回独立実装レビュー（読み取り専用GPT-6.2 Astra／Medium）は同候補SHAに **APPROVED**。必須指摘・緩和なし。自力修正と支援は未消化。
- [実装PR #40](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/40) を通常マージ。実装統合 `b7ce7efcac6da0263f13b538acf142e89b511c2c` は試験済み候補と同一tree。通常バッジ手動確認と本人試用は、配布物・挙動不変のため非該当。
- [検証・レビュー・統合の証拠](../reports/TASK-046/REPORT.md)。

- [対象SHAの手動CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46271719740) は適格既存実行0件を照合後に1回だけ起動し、PASS。入力・実行head・checkout一致。最後のEdge portableまで合格。TASK-001候補境界だけ非該当で、FAIL・未実行の必須工程なし。記録統合では再dispatchしない。
