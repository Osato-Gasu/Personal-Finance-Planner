# TASK-025 検証・統合記録

- 基準 Main `9399e79fc5d08b23b0da529e522598373ee09261`。
- 試験・独立レビュー済み候補 `8eee3035cbffec963ea6580c5e35cc57fed981d2`。
- [実装PR #5](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/5) の Main 統合SHA `51746b9171c122873565f26abe047194f068b697`。統合の親は基準と候補で、統合ツリーは候補と完全に同一。
- 新規ローカルCodex経路で単独実装。共通参照 `ed43e24f4381e0fa345ef65d799c033481c9fb2d` の同一ツリーで AGENTS.md（blob `1c5eaf1de657be085830d28241ff04e95d989c97`）と RULES.md（blob `9bb4cd9a6e62494d044e28a4f8799073fb4fdcb6`）を照合。Shared claim・DEV-06予約なし。

## 基準・候補・統合後の実ツリー

全行を同じWindows環境の Windows PowerShell 5.1.22621.6133 と PowerShell 7.7.0 で別プロセス実行。統合後はリモートから取得した Main を隔離チェックアウトした。基準・候補・統合後の出力抜粋は [verification.txt](verification.txt)。

| 独立に実行した検査 | 基準（両PS） | 候補・統合後（両PS） |
| --- | --- | --- |
| `validate-project-overlay.ps1` | FAIL（exit 1）。対応する英語マーカー4件だけを欠落と診断 | PASS（exit 0）。製品・監査の同一性検査も通過 |
| `validate-ai-governance.ps1`（overlay呼出元） | FAIL（exit 1）。同じ4件 | PASS（exit 0）。overlay、Shared lock schema 2・ACTIVE数を確認 |
| `test-task-formats.ps1`（TASK-024専用回帰） | PASS、62件 | PASS、62件 |
| `test-governance-contract.ps1` | 既存FAIL。旧 `docs/ai/TASKS.html` の鮮度 | 同じFAIL。同じ先頭差分位置4916、現物の長さ4946は不変。新規TASK行で期待長のみ6167→6428。以降の契約アサーションは未到達 |
| `test-task-html-contract.ps1`（鮮度とは別） | PASS、28件 | PASS、28件 |
| `test-shared2-bootstrap-smoke.ps1` | 既存FAIL。固定版がリリース済みの数値semverではない | 同じFAIL |
| `test-shared-sync-contract.ps1` | 既存FAIL。smoke accepts exact env target | 同じFAIL |
| `test-task020-boundary.ps1` | 既存FAIL。過去の `.claude/skills/ci/SKILL.md` が対象外差分 | 同じFAIL |

基準→候補、基準→実装統合の `git diff --check` はPASS。許可外のパスに差分なし。root HTML の blob は `d393ba12064b8d72f7849ee27ac1969d36254537`、チェックアウト実ファイルのSHA-256は `FF3D3E43B2595D335BF79E5AED476CD2F519FCF46D9B0D83A0482C293B3C6B56`。製品仕様ツリー（`e3af574e018b7fb95715ee68ddec076c89f5cd1d`）・ソースツリー（`6a961e90d7c86a24619c03a5678af81cdf5ceff1`）、ルール・保存・製品ハッシュ台帳・検査・CI・旧HTML・SharedSync・TASK-021/022/024は変更なし。

## 独立レビューと統合判断

進行・実装に関わっていない読み取り専用のローカルCodex別担当が、上記の試験済み候補SHAを **PASS** と判定。ラベルを取り除けばPROJECT.mdが基準とバイト単位で一致し、各ラベルは自項目の意味に対応することを確認。許可パス、検査・ハッシュ・製品の同一性、両PowerShellの比較証拠を照合し、阻害指摘なし。レビュー担当は編集、push、統合を行っていない。統合直前もMainは基準SHA、PR #5のheadは候補SHA、競合・変更要求なし。Main保護および適用rulesなし、`governance` は非必須。必須のローカル確認と独立レビュー後、通常のPRマージで取り込んだ。

## 自動CI

| 実行 | GitHubでの実結果 |
| --- | --- |
| [基準Main](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46166155419) | `Validate governance (PowerShell 7)` でFAIL。英語マーカー4件。次工程以降は未到達 |
| [作業枝push](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46167043761)・[PR #5](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46167062178)・[実装統合後Main](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46167251048) | いずれも `Validate governance (PowerShell 7)` はPASS。次の `Test governance contract (PowerShell 7)` が既存の旧HTML鮮度でFAIL。後続の旧契約、Windows PowerShell 5.1、Node・製品検査、portableなどはCI未到達 |

旧HTML・Shared2・SharedSync・TASK-020境界は対象外の既存残課題。TASK-021のCloud確認とTASK-022の後続経路はそのまま。手動CI、最新版バッジでの試用、製品の起動・操作、公開、本番データ・OS設定・GitHub保護の変更は行っていない。

## 選択肢／採った案／理由

- 本文の英訳・検査条件の変更・対応箇所へのラベル追記のうち、ラベル追記を採用。既存本文を保持し、各語を対応する安全項目の文脈で読めるため。
- 既存の非必須CI失敗を別件として残すか同時に直すかは、別件として記録する案を採用。基準にも再現し、旧HTML・SharedSync・CIの修正は対象外のため。
- 実装PRと完了記録PRを分離。試験・レビュー済みの候補を変更せずに統合し、その実ツリーで得た証拠を後からMainに保存できるため。証拠をMainに保存・確認してから、専用の一時worktree、ログ用一時ディレクトリ、作業枝だけを片付ける。他の作業資源は対象外。
