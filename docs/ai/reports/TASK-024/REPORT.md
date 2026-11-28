# TASK-024 検証・統合記録

- 基準Main `ebc5180938365172e7c9ed9dd0ad030fc9128bd0`、実装候補 `9c5cbe7b02cb60814a38b5882d9d3fffa0102cf5`。
- Projectの新規ローカル経路を単独で使用。共通参照先Main `ed43e24f4381e0fa345ef65d799c033481c9fb2d` の2ファイルを同一Gitコミットで確認（AGENTS.md blob `1c5eaf1de657be085830d28241ff04e95d989c97`、RULES.md blob `9bb4cd9a6e62494d044e28a4f8799073fb4fdcb6`）。先行TASK・作業枝・PRの同範囲の進行なし。
- Windows PowerShell 5.1.22621.6133／PowerShell 7.7.0。Node.js 24.19.0／npm 11.17.0。

## 基準と候補の比較

| 局所・関連検査 | 基準 | 候補 |
| --- | --- | --- |
| `validate-ai-governance.ps1`（両PS、各クリーンworktree） | 021/022/023のID・状態・フェーズで誤診断9件、exit 1 | 誤診断0件。従来のoverlayの4件でexit 1 |
| 同じ基準worktreeを `-ProjectRoot` にして比較（両PS） | 上記9件 | 同じoverlayの4件だけ。対象文書に入れ替えなし |
| 未変更のoverlayを基準・候補で直接実行 | FAIL。monetary、effective rule、double counting、data preservation | 同一の4件 |
| `test-task-formats.ps1` | 未導入 | 62ケースPASS、両PS。正本の020–023、ひな形、異常/混在/欠落/重複/ID、引用、3–6桁、旧参照、ACTIVE整合 |
| `test-governance-contract.ps1`（実ツリー） | 旧HTMLが既にstale | 同じ既存FAIL。TASK追加により期待HTMLの長さだけ5913→6170、コミット済みHTMLは4946・無変更 |
| 同じ未変更の統制契約を使った旧負例 | 両PSで35 assertion PASS | 同左。合成の数値semver lockと生成HTMLを使い捨てfixtureにのみ用意し、旧スクリプトを変更せず旧負例まで実行 |
| 旧HTML契約 | 両PSで28件PASS | 同左 |
| Shared2 bootstrap、SharedSync、旧TASK-020境界 | 既存FAIL。released numeric semver、exact env target、既存の .claude/skills/ci/SKILL.md | 変更なし |
| `npm ci`、`typecheck`、`lint`、`format:check`、`test`、`verify:launcher` | PASS。27ファイル603件 | 同左。最終候補で再実行 |
| `git diff --check`、許可パス、root HTML | 基準blob `d393ba12064b8d72f7849ee27ac1969d36254537` | PASS。同一blob。TASK-020〜023・CI・旧HTML・Shared・製品・計算・保存に差分なし |

製品の起動・実機操作、手動CI、Shared claim、公開、本番データ、OS設定、GitHub保護の変更は行わなかった。

## 判断と独立レビュー

- 番号による除外、旧検査の撤去、形式固有キーで分ける案のうち、形式固有キーで分ける案を採用。正本の誤診断だけを消し、履歴と旧検査を維持できるため。
- 読み取り専用の独立レビューでは、初回の試験済みSHA `28f6f67f5572b044a3b0edc69919701176e5139d` の3桁固定、引用ID/状態の拒否、引用内が空白のタイトルの誤受理を指摘された。修正し、桁数境界・引用・空白を回帰試験に追加。
- 変更後の最終候補 `9c5cbe7b02cb60814a38b5882d9d3fffa0102cf5` は、別の読み取り専用担当による独立再レビューでPASS。形式、現行異常系、旧状態・参照・整合検査、変更範囲に統合を妨げる指摘なし。

## PRとMain統合

- [実装PR #3](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/3) のheadは試験・レビュー済み候補と完全一致。リモートMainは基準SHAのまま、競合・変更要求なし。GitHubのMain保護および適用rulesはなし、`governance` は非必須。必須のローカル検査と独立レビューを通した後、通常PRで統合。既存の非必須CIまで直す案は、依頼範囲外なので採らなかった。
- 実装の統合SHA `791623a7b75f3f25b683efbcbfffaf271454d1c0`。統合ツリーはレビュー候補と同一。このSHAを隔離チェックアウトし、両PSで専用62件PASS、実ツリーの統制検査はoverlayの既存4件のみ（exit 1）。root HTMLのblob一致、ファイルのSHA-256 `FF3D3E43B2595D335BF79E5AED476CD2F519FCF46D9B0D83A0482C293B3C6B56`。
- 自動CIは[基準Main](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46164098424)、[作業枝push](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46165752345)、[PR](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46165766323)、[統合後Main](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46165863655) とも checkout 後の `Validate governance (PowerShell 7)` まで実行しFAIL。基準は現行TASKへの誤診断、候補以降の3実行はoverlayの同じ4件であり、TASK誤診断はなし。後続の旧契約・PowerShell 5.1・Node・portableなどはCI未到達。CIを回避・変更せず、手動実行もしなかった。
- 当作業専用の隔離worktreeと一時fixture、共通参照の一時cloneを削除。予約は対象外で登録なし。他のworktree、枝、予約、設定には触れていない。
