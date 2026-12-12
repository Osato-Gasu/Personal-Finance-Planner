---
schema: 1
id: TASK-091
title: "過去のTASK記録を保ちながらガバナンス検査を整合させる"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-091
touches_paths: ["tools/validate-ai-governance.ps1", "tools/test-governance-contract.ps1", "docs/ai/PRODUCT_IDENTITIES.yml", "docs/ai/tasks/TASK-091.md"]
verification: NOT_RUN
runtime: NOT_REQUIRED
ci: NOT_REQUESTED
next_action: "形式の境界を検証し、契約試験と独立レビューを行う"
shared:
---

# TASK-091｜過去のTASK記録を保ちながらガバナンス検査を整合させる

- 基点 `cd5ef1efd02e01cbe57d9a7ba72b28b42b9a35b7`。共通適用・読取版 `b1cb8821b34938bcbecbac146900713b60fbd9e9` の `AGENTS.md`・`RULES.md`。担当セッション方式。既存TASKの状態・履歴・本人試用TODOを一括補完や状態値置換で変更しない。
- CIのガバナンス検査は基点とTASK-090候補に同一99件の不一致を報告した。既存形式・状態値を認識する範囲と現行契約の境界を固定し、現行の欠落・不正値・未知形式・混合形式・ID不一致を引き続き拒否する。
- 独立レビュー：要。検査の迂回や履歴の意味変更を防ぐため、同一候補・正負両例・実データに対する結果を独立した読み取り専用の GPT-6.3 Astra／Medium が確認する。
- 合格条件：既存の過去形式の代表例を受け入れ、現行形式の欠落・不正値・未知形式・混合形式・ID不一致を拒否。実リポジトリの検査とPowerShell 7／5.1契約試験、CIを合格させる。製品コードとTASK-090の固定条件・候補履歴は維持する。
- 許可：担当が実装・自己試験・独立レビューの起動、作業枝push、PR作成、CI、Main統合、統合後確認とDONE記録を行う。候補は初回・自力修正・支援5枠の最大7。CI失敗の別原因や境界が確定できない場合は合格にせず停止する。
- 着手解釈：既存記録の意味を変更せず、認められた既存記録と現行の不正な新規記録を区別する。検査対象の迂回や実データの書換えをせず、実記録と正負の契約試験を証拠に合否を判定する。
- 本人の指示（2026-12-13）により、現行 Main の製品資料とバイト一致を確認した DATA_MODEL・CALCULATIONS の識別ハッシュのみ更新する。検査は維持し、変更した資料の負例も検証する。再開時の共通最新読取版は `fcf101cef223f1fb8041ccb07c7eaf5b13022f60` の `AGENTS.md`・`RULES.md`。適用版と区別する。
- 形式境界：短縮された `id` 形式は既存の TASK-075〜081 に限定し、各記録の必須・許容キーとID・状態・検証結果等を検証する。旧 `task_id` 形式は既存の TASK-020 に限定。TASK-071・073・074 の過去の省略と TASK-074 の既存項目だけを個別に許容する。`MERGED` は統合済みの状態、`NOT_RUN` は実行前、`PENDING_USER_TRIAL_LATER` は本人試用が残る状態、`PASS_WITH_KNOWN_HARNESS_ISSUE` は既知の試験器問題付き合格を示し、他の状態に置換しない。
- 初回候補 `cac93bb37078352feb5d072b1ee047412c9929a1` は独立レビューで必須指摘3件：TASK-074の例外値、短縮形式の項目と検証結果、旧形式による新規IDの迂回。自力修正1回でそれぞれ値・項目・IDの制約と負例を追加し、後継を再検証する。通算2候補／上限7。
- 自力修正候補 `dc9517c9dfe31d84fc65dda156659295c89211b3` は再レビューで必須3件：形式変更による過去の検証結果変更、全ゼロ基点、不正なスカラー値。支援第1段 GPT-6.2 Sol／High の隔離差分を担当が取り込み、同一候補の負例と検証・独立レビューを行う。後継発行で通算3候補／上限7、残り4。
