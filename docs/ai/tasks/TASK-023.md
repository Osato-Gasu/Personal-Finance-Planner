---
schema: 1
id: TASK-023
title: 新規開発のローカルCodex経路への移行
kind: chore
status: DONE
mode: strict
risk: normal
owner: ローカルCodex（進行）
branch: local/TASK-023
touches_paths: ["AGENTS.md", "docs/ai/PROJECT.md", "docs/ai/tasks/TASK-023.md"]
verification: PASS
runtime: NOT_REQUIRED
ci: FAIL
next_action: なし。旧governance CIの失敗は非必須として記録し、修復を本TASKに混ぜない
shared:
---

## Requirements

- 新規作業をローカルCodexで着手・実装・確認できるよう、入口とProject固有の手順を整える。共通規定を複製せず、Codexの適用境界を維持する。
- 新規は進行役と別のローカルCodexによる委任を既定とし、本人が実装方式を「単独」と明示した場合だけ同じ担当で実装・修正する。起動・再開経路と許可が揃わなければ未確認で止める。
- 既存TASK・合意済み経路には遡及しない。TASK-021はCloud実測未完了、TASK-022は後続。固定の仕様・履歴・Shared pin・複製・手順を残す。

## Acceptance

- 新規の委任、明示単独、既存TASKの再開で、担当・適用版・許可が混ざらないことを確認する。手順の確認と、別セッション起動・再開の実測を区別する。
- 既存の関連するローカル検査・参照整合・`git diff --check` を確認し、基準Mainの既存失敗を区別する。
- **独立実装レビューは必須。** 影響範囲は適用境界・各操作の許可・旧TASK保全。候補SHAと試験証拠を、実装に関わらない別の読み取り専用担当が確認する。未実施・未確認を合格にしない。

## 対象外と許可

- 当初は実装・関連検証・ローカルコミットのみ可。以下の「Main統合への引継ぎ」に今回の追加許可を記録する。Shared claimは行わない。
- 製品コード・計算・保存形式・root HTML・実データ・依存・CI・GitHub権限・OS・設定は変更しない。
- TASK-021/022の実装・移行・完了処理は行わない。手動CIと製品実機試用は対象外。通常push・PRで自動起動したCIは記録する。

## 着手時の照合

- 基準Main `d349bb7c0958eb5a568ae0dc2218063f033ffdbc`。TASK-023の記録・同番号の作業枝・該当PRの重複なし。
- 旧Sharedは `4.0.0-rc.2` / `3fd6da1bd021b64891e716030e0217c4dc27f663` のまま。
- `Osato-Gasu/ai-dev-workflow` のMain `ed43e24f4381e0fa345ef65d799c033481c9fb2d` から同一SHAのAGENTS.mdとRULES.mdを照合。
- 2026-11-29、claimを行わず照合済みMainからローカル作業枝を作成。着手記録 `944e41c77747bb7a483cdbe384ce94306d4de493` では実装担当の別起動許可待ち。読み取り専用レビューは依頼で明示。

## 基準Main相当のローカル検査（移行候補の判定ではない）

- PASS: Sharedチェック（固定版のリポジトリ・コミット・版を照合、旧形式TASK-020の警告1）、完了補助のシミュレーション37件、旧TASK一覧HTML契約28件。
- PASS: npm ci、typecheck、lint、format:check、test（27ファイル・603件）、verify:launcher（root HTMLの前後SHA-256一致）。
- 既存FAIL: project overlay（英語マーカー4件）、TASK-020境界（既存の .claude/skills/ci/SKILL.md の差分）、旧governance（TASK-021/022の旧形式非互換）、Shared 2 bootstrap（固定版が数値のみのsemverではない）、SharedSync契約（exact env target）、旧governance契約（既存一覧HTMLが古い）。これらの修正は対象外。

## 実行経路

本人の追加許可を受け、今回の移行はローカルCodexの進行役と別のローカルCodex実装担当による委任で実行。同じ進行セッションからネイティブのローカルCodexサブエージェントを起動し、初回実装終了後に同じ担当セッションを再開した。同一のローカルチェックアウト、作業枝 `local/TASK-023`、候補HEAD、クリーンな作業ツリー、操作許可の継続を確認した。

実測は今回の起動・再開経路に限る。別クライアントや進行セッションをまたぐ永続再開、単独と既存Cloud経路の起動は未確認。この時点では起動・再開の許可は本TASKの委任に限り、push・PR・Main統合は未許可。

## 候補の検査証拠

新しい常設検査は追加せず、入口を読み進めたときの分岐、Markdownの相対リンク・見出しと共通参照先2ファイルのGitオブジェクトを一時検査で照合した。3ケースは文書の整合確認であり、各経路を別セッションで起動した結果ではない。

| ケース | 照合した担当・版・許可 | 結果 |
| --- | --- | --- |
| 新規、方式指定なし | 進行役と別のローカルCodexが実装。Projectのローカル節と固定共通参照版。実装・起動が許可済みでもpush・統合は別。手配経路や許可がなければ未確認で止め、代替しない。 | PASS |
| 新規、本人が「単独」と明示 | 同じ担当・セッションで実装・修正し、参照版は新規委任と同じ。独立レビュー必須なら別担当。方式指定は操作許可ではない。 | PASS |
| 既存TASKを再開 | Shared経路は既存の担当・pin・許可を保つ。TASK-021/022は維持し、未claimかつpush許可なしならclaimしない。記録済みのローカル経路は同じ枝・担当・参照版・許可で再開し、Sharedに切り替えない。 | PASS |

Windowsローカル、Node.js 24.19.0／npm 11.17.0／PowerShell 7.7.0で確認。差分対象はAGENTS.md・PROJECT.md・このTASKだけ。TASK-021/022、Shared lock・複製、製品、root HTML、CIは基準Mainのまま。

| 検査 | 結果 |
| --- | --- |
| 参照と適用境界、変更パス、`git diff --check` | PASS |
| `shared.ps1 check -Root . -SharedRoot <Shared checkout>` | PASS。固定版の同一性を検査済み。旧形式TASK-020の警告1件のみ。 |
| `npm ci --no-audit --no-fund`、`typecheck`、`lint`、`format:check` | PASS |
| `npm test` | PASS。27ファイル・603件。 |
| `npm run verify:launcher` | PASS。root HTMLの前後SHA-256一致。Cloud可否は未検証。 |
| `npm run test:completion`、`test-task-html-contract.ps1` | PASS。完了補助37件、旧HTML契約28件。 |
| `validate-project-overlay.ps1`、`test-task020-boundary.ps1`、`test-shared2-bootstrap-smoke.ps1`、`test-shared-sync-contract.ps1` | FAIL。基準Mainと同じ診断。 |
| `validate-ai-governance.ps1` | FAIL。基準MainのTASK-021/022で生じた旧形式不一致に、同じ型のTASK-023の診断が増えた。 |
| `test-governance-contract.ps1` | FAIL。基準Mainで既に旧一覧HTMLが古い。TASK-023追加で期待バイト数は変わったが、既存HTMLと失敗の種別は同じ。 |

既存のShared 2.x検査・生成物の修復は移行に混ぜない。TASK-022の予定範囲にも手を付けていない。Windows実機のportable試験・試用、Cloud検証、CIは今回の対象外。

## 独立レビューと返却

- 対象は試験済み候補 `8dbb60c3367fa7dd5ac25b6340a85df99a63c525`。進行・実装に関わらない別の読み取り専用担当が、検査証拠、新規／固定／記録済みローカル再開の適用境界、権限と代替禁止、共通参照版とCodex対象外、旧TASK・Shared・製品の保全を確認した。判定は `NO_BLOCKING_FINDINGS`、修正要求なし。
- この追記は結果の記録だけ。レビュー対象のAGENTS.md・PROJECT.mdは候補と同じGit blob。差分の範囲・空白と固定版を再確認したうえで、ローカル依頼分を返却する。
- ローカル返却時点ではpush（claimを含む）、PR、Main統合は未許可・未実施。TASK-021のCloud実測は未完了のまま、TASK-022は後続。

## Main統合への引継ぎ

- 2026-11-29、本人がローカルCodexの引継ぎ担当に、TASK-023に限る必要最小限の修正・試験、既存 `local/TASK-023` への通常push、PR作成、必須ゲート後のMain統合、統合後確認、証拠保存と専有資源の整理を明示許可。引継ぎは単独で行い、元の委任実装を繰り返さず、製品・他TASK・CI設定・権限や保護・公開には手を付けない。手動CI、CI回避枝、Mainへの直pushは使わない。
- GitHubのMainは基準 `d349bb7c0958eb5a568ae0dc2218063f033ffdbc`。作業枝の最終引継ぎ候補は `086d8b4dab6396348b54ed1e4953185813354d6a`。引継ぎ開始時に同じ作業を行うリモート枝・PR・稼働中の担当を確認できなかった。共通参照先の最新Mainは既存の固定版 `ed43e24f4381e0fa345ef65d799c033481c9fb2d` と一致し、AGENTS.mdとRULES.mdの原本を同一SHAで照合した。Codexの工程はProject側、旧Sharedは既存の固定経路に限り、DEV-06は対象外。
- 独立レビュー原本は `8dbb60c3367fa7dd5ac25b6340a85df99a63c525` に修正要求なし。最終引継ぎ候補との差分はTASK記録のみで、規定本文・適用境界・検査は不変。統合準備の差分もTASKの状態・許可と照合結果の記録のみ。レビュー済みのAGENTS.md・PROJECT.mdのGit blobを保持する。
- 最終引継ぎ候補で型・lint・書式・全体27ファイル603件・ランチャー鮮度・`git diff --check`・参照と適用境界を再確認してPASS。差分はAGENTS.md・PROJECT.md・TASK-023.mdだけ。製品とroot HTMLは基準Mainと同一。製品の実機起動はしていない。
- 旧governance検査は基準MainのTASK-021/022に各3件、候補ではTASK-023に同種の3件（id・status・phase）が追加。旧一覧HTMLも基準Mainから既に古く、TASK-023により期待バイト数だけが変わる。旧検査・旧生成物の修復を今回の差分に混ぜない。
- 選択肢は既存枝の候補を通常PRに出す、実装をやり直す、旧検査を今回修復する、の3つ。既存枝の通常PRを採用。実装・レビューが済んでおり、他TASK・旧検査への変更を加えずに自動CIと実際の必須ゲートを照合できるため。

## Main統合・統合後確認

- [PR #1](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/1) で、TASK記録のみ追記したヘッド `c4621ef5466bf6b1b9fa45e937382c25efcb516d` を通常mergeし、統合SHA `e94f3bf7eedcb574d34a8120c303824a9cb34159` を取得した。
- 自動CIの [作業枝push](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46163793106)、[PR](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46163818971)、[統合後Main](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46163914156) はFAIL。作業枝・PRは旧governanceの最初の検査で止まり、型や全体試験などの後続段階はCI未実行。PRログでは基準MainにあるTASK-021/022の6件とTASK-023の3件を確認。手動CIは実行していない。
- 選択肢は通常統合、任意CIの修復まで保留。通常統合を採用。GitHubで `governance` は非必須、Mainの必須チェック・保護ルールは設定なし、PRは最新Mainに対して競合・変更要求なし。Projectの統合前検査はローカルで全件PASSし、旧形式のFAILは隠さず記録した。CI、権限、保護の変更や回避操作はしていない。
- `origin/main` の統合SHAをGitHubと照合し、統合ツリーがPR候補と一致することを確認した。AGENTS.mdからProjectの新規委任・明示単独・既存再開へ辿れる。root HTMLのGit blob `d393ba12064b8d72f7849ee27ac1969d36254537` は基準Mainと一致。製品・CI・TASK-021/022と固定Shared資料は無変更。root HTMLの実機起動とportable試験は未実施。
- 検査・レビュー・照合の証拠を保存し、引継ぎで作った一時検査worktree 2つと共通規定の一時cloneを削除した。DEV-06は対象外。本TASKで専有した予約・保持はない。完了記録はこのTASKだけを変更する通常PRで反映し、反映確認後にこの引継ぎで作ったリモート作業枝を整理する。既存ローカル作業枝・通常フォルダー・ユーザーデータ・他TASKは残す。
