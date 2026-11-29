# TASK-031 手動CIのSharedSync終了コード回帰

[タスク](../../tasks/TASK-031.md) · [試験証跡](verification.txt)

## 選択肢と採った案

既存の59件を各ホストで二重実行しないよう、手動CIの2つの直呼びを、同じPowerShellの実行ファイルを別プロセスで起動して既存の `test-shared-sync-step-exit.ps1` に置き換えた。ハーネスは同じ実行ファイルで既存の契約スクリプトを動かす。正常の場合は各ホストで同じ59件を1回実行する。別の負例は意図的な実違反を既存のアサーションが拒否するところまで進み、59件の正常実行にはならない。

- 契約の直呼びを残してハーネスを追加すると、正常59件を各ホストで重複実行する。
- ハーネスをstep内で直呼びする案は、両ローカル実ホストで正常59件と期待どおりの負例を報告しても親stepが1を返した。負例の子プロセスが設定した `$LASTEXITCODE` が親stepに残るため。
- 採用案は同じホストの実行ファイルを `-NoProfile -NonInteractive -File` で起動し、ハーネスプロセス自身の成否を親stepに渡す。後段での成功化、`continue-on-error`、試験ハーネス・アサーションの変更はない。

## ローカル試験と独立レビュー

基準 `910e45d6da0a84f69ce0056bb28243c3f245dab1`。試験・レビュー済み候補 `6b0cf86fa8d1bfc4f4a21fc50b2acad8800a650d`（tree `224805688a469cf89cd1cb5a61d81b4688a1fefb`）。差分はCIの2つのstepと説明コメント、および新規TASKのみ。手動起動、候補SHAガード、checkout、`contents: read`、TASK-001専用ref、その他のstepは順序も含めて不変。旧契約・ハーネス・固定lock・製品・起動・root HTML・TASK-029/030は変更していない。

[Actions runner v2.338.2の標準shell](https://github.com/actions/runner/blob/v2.338.2/src/Runner.Worker/Handlers/ScriptHandlerHelpers.cs) と同様に、`ErrorActionPreference=Stop` と末尾の `LASTEXITCODE` 伝播を付けたstepファイルを各実ホストでドットソースした。通常のハーネスは自分で隔離コピーを用意し、正常59件と、そのコピーでの許可外書き込みを拒否する既存の負例を確認する。

別の外側負例では、ハーネスには変更を加えず、外側の隔離プロジェクトのapplyスクリプトだけに `keep.txt` を変更する処理を加えた。既存のlock-onlyアサーションが正例の段階で失敗し、その診断を受けてハーネス自身が停止。後続stepは標準の成功時実行を模したゲートに sentinel を置き、正常時だけ到達することを確認した。各ケースで隔離した呼出し元のファイルハッシュと無関係なtemp sentinelは不変、内外のfixtureも残っていない。

| 観測 | PowerShell 7.7.0 | Windows PowerShell 5.1.22621.6133 |
| --- | --- | --- |
| 基準の契約直呼び | 59件1回、親0 | 59件1回、親0 |
| 比較用のハーネス直呼び | 59件1回、期待負例の終了コードが残り親1 | 同左 |
| 候補のworkflow呼び出し、正常と既存の内側負例 | 59件1回、内側負例1、親0、後続到達 | 同左 |
| 候補のworkflow呼び出し、外側負例 | 実違反の診断、親1、後続未到達 | 同左 |
| 実装統合Mainのworkflow呼び出し（ローカル再試験） | 正常0・外側負例1、内側負例1、後片付け確認 | 同左 |

Node.js 24.19.0／npm 11.17.0で `npm ci` とProject merge_check（typecheck、lint、format:check、27ファイル603テスト、verify:launcher、基準と候補のdiff check）がPASS。両ホストの統制バリデータもPASS。root HTMLは基準・候補・実装統合で同じblob `d393ba12064b8d72f7849ee27ac1969d36254537`、SHA-256 `ff3d3e43b2595d335bf79e5aed476cd2f519fcf46d9b0d83a0482c293b3c6b56`、候補と統合実ツリーで鮮度PASS（316608 bytes）。

独立実装レビュー第1回は **APPROVED**、必須指摘なし。進行・実装に関わっていない別のローカル担当が、読み取り専用で候補SHA／tree・差分、両実ホストの同一スイートと負例・親stepの終了・後続未到達、ハッシュと一時データの掃除、手動起動・ガード・checkout・権限・後続検査不変を照合した。レビュー担当は再試験・差分編集・GitHub操作をしていない。

## 統合とGitHub Actions

[実装PR #18](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/18) は通常マージ。適用されるGitHub必須チェック・正式承認はなし。実装統合SHA `785c0dab6d56253eb0e23e76364969c15f00d81c` の2親は基準・試験済み候補で、treeは候補と一致。GitHubから取得した実ツリーで再確認した。

[Actions実行 46241531299](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46241531299) は **PASS**（`workflow_dispatch`、attempt 1）。対象SHAへの適格な既存実行は0件。2026-11-29 08:12:54 UTCに `ref=main`、`candidate_sha=785c0dab6d56253eb0e23e76364969c15f00d81c` で1回だけ送信した。APIのhead、checkoutログのSHA、SHAガードの入力はすべて一致し、ガードも成功した。[governance job](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46241531299/job/141279208637) は08:20:16 UTC終了。runner 2.338.2、イメージ `windows-2025-vs2026`。

| step | 判定 |
| --- | --- |
| 1–3 セットアップ、checkout、候補SHAガード | PASS |
| 4 TASK-001専用ref | 非該当。通常のMain実行 |
| 5–7 PS7の統制検査と現行smoke | PASS |
| 8 PS7 SharedSync | PASS。PS 7.6.10で正常59件、内側の実違反はexit 1、後片付け確認 |
| 9–11 PS5.1の統制検査と現行smoke | PASS |
| 12 PS5.1 SharedSync | PASS。PS 5.1.26100.33822で正常59件、内側の実違反はexit 1、後片付け確認 |
| 13–24 Nodeセットアップ、依存導入、型・lint・format・全体試験、固定ルール・NISA・iDeCo・概要、ビルド・root HTML鮮度 | PASS |
| 25–26 完了自動化の隔離試験 PS7／PS5.1 | PASS |
| 27 最後のportable自動試験 | PASS。Edgeの `file://` |
| 53–55 ランナー後処理 | PASS |

失敗・未到達なし。既存checkout/setup-node actionのNode.js 20非推奨警告は出たが、対象stepは成功した。再発火・再実行はしていない。完了記録のみの統合SHAを追加で手動起動しない。

## 対象外と整理

製品・起動差分がないため「最新版」「レビュー候補」「Main」のブラウザー試用はいずれも非該当。既存のportable自動検査は上記のとおり。Shared実同期、Cloud、公開・配布、実データ、OS設定は変更していない。試験用fixtureの掃除・不変性を確認済み。記録統合後は、このTASKの専用枝・worktree・一時証拠作業領域だけを、SHAと所有範囲を照合して整理する。
