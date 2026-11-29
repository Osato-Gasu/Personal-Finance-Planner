# TASK-021 — CLOUD_SETUP（実測記録）

測定日: 2026-11-29。実行環境: **Windowsローカルの開発機**（PowerShell 7.7.0 / Node.js v24.19.0 / npm 11.17.0）。対象コミット: 基準Main `1597b52936e17f0cc09440d5f0e55cff3de1e3bb`。

## この文書の位置づけ（必読）

- TASK-021の本来の目的は **Codex Cloud 環境での実測** だが、2026-11-29時点で規定のCodex Cloud環境をこの実行から利用・確認できなかったため、**Cloud実測は未実施（未検証）**。ユーザーの指示（2026-11-29「そのままローカルでMain統合まで」）により、本TASKをWindowsローカルで単独実施しMain統合まで行った（PROJECT.md「決定」2026-11-29参照）。
- したがって本書の数値・結果は **すべてWindowsローカルの実測** であり、Codex Cloud の結果ではない。「ローカルでの検査結果をCloudの結果にはしない」（PROJECT.md「Codex Cloud の注意」）に従い、Cloud側の項目はすべて「未実施」として残す。
- Cloud環境固有の項目は、ユーザー決定（2026-11-29）により本TASKの対象外とした。実際にそのCloud環境を使う作業が生じた時点で、その環境上の新規の確認として末尾の「Cloud環境固有の未実施項目」を参照する。
- 本報告は **自己確認のみ（独立検証なし）**（ユーザー指定。直行・低リスク・Cloud実測と文書のみのため）。

## 実測した環境セットアップ手順（Windowsローカル、2026-11-29）

1. Node.js 24（`.nvmrc` = 24、`package.json` の engines = node 24.x）: v24.19.0 で実測。npm 11.17.0。
2. 依存導入: `npm ci`（3.6秒。`package-lock.json` は不変を `git status` で確認）。
3. PowerShell: pwsh 7.7.0（このWindows開発機では既定でPATHにあった。**Cloudの話ではない** — Cloudでは pwsh はPATHに無い、が2026-10-11の観測）。
4. リポジトリ取得: GitHub から `git fetch`（ローカル実行はallowlist制の対象外）。

## Codex Cloud 向けセットアップ案（2026-10-11の記録に基づく・今回は未検証）

以下は2026-10-11に観測された事実の記録と、そこからの推測を含む案。現行Cloud環境での再実測は未実施:

1. Cloudの既定のローカルブランチ名は `work` で、`task start` が作る `work/TASK-NNN` と衝突する。先に `git branch -m work cloud-work-saved` で改名する（削除しない）。現行環境での要否は未確認。
2. `pwsh` は PATH に無い。PowerShell 7（当時 7.4.6 linux-x64 tarball）を取得・展開し、**起動するプロセスの PATH にだけ**追加して使う。導入物はリポジトリ内か一時領域に置けるかの確認も未実施。
3. ネットワークは allowlist 制。GitHub の fetch と `work/*` の push は通る（2026-10-11観測）。
4. リポジトリ外への書込みは拒否される（2026-10-11観測）。今回の再確認は未実施。
5. Node / npm: Cloud側で `node --version` を確認する（24が期待値）。24が無い場合の導入手順は今回未検証。

## 許可ホスト一覧（見込み）

| ホスト | 用途 | 区分 |
| --- | --- | --- |
| github.com | fetch / `work/*` push / release tarball 取得 | 2026-10-11観測（fetch・push可） |
| objects.githubusercontent.com | release tarballの実体取得 | 推測（当時tarball導入が成功した記録から） |
| registry.npmjs.org | `npm ci`（レジストリ本体） | 推測（npm既定）。Cloud可否は未確認 |

- Cloudはallowlist制。ローカル実行（本測定）はこの制限の対象外。
- `npm ci` は監査（audit）でレジストリへ追加リクエストする。Cloudで拒否された場合は `--no-audit` を試す価値があるが、**未検証**。

## 結果表（実行環境: Windowsローカル 2026-11-29）

| コマンド | 結果 | 所要 | 備考 |
| --- | --- | --- | --- |
| `npm ci` | PASS | 3.6s | `package-lock.json` 不変（`git status` で確認）。npm audit により既存依存の脆弱性報告 14件（11 moderate, 3 high）— 依存更新は本TASK対象外、記録のみ |
| `npm run typecheck` | PASS | 2.2s | tsc --noEmit |
| `npm run lint` | PASS | 6.0s | eslint |
| `npm run format:check` | PASS | 1.9s | prettier --check、全対象ファイル OK |
| `npm test` | PASS | 2.0s | vitest run: 27ファイル / 603テスト 全PASS |
| `npm run test:rules` | PASS | 1.1s | 69テスト |
| `npm run test:nisa` | PASS | 1.0s | 68テスト |
| `npm run test:ideco` | PASS | 1.0s | 86テスト |
| `npm run test:overview` | PASS | 1.0s | 28テスト |
| `npm run verify:launcher` | PASS | 1.1s | `launcher freshness: PASS (316608 bytes)`。**root HTML は書き換わらなかった**（`git status` で不変を確認、差分なし） |
| `pwsh docs/ai/shared/tools/shared.ps1 check -Root .` | PASS | 1.6s | 0 fail / 2 warn（下記） |
| `git diff --check` | PASS | <1s | 基準SHAとの差分に空白エラー無し |
| `npm run test:portable` | 対象外 | — | Windows + Edge/Chrome（local/user_only。本TASKの対象外） |
| （Cloud環境での上記全行） | **未実施（対象外）** | — | 規定のCloud環境を確認できず。ユーザー決定（2026-11-29）により本TASKの対象外。この行は上の実測値がWindowsローカルのものであることの明示を兼ねる |
| `pwsh tools/test-task-formats.ps1`（補助） | PASS | 36.4s | 62 cases 通過。正本020–023の `active_tasks=0` assertion は `status: READY` 前提（`ACTIVE` にするとFAIL。tools変更は本TASK対象外のため READY を維持） |
| `pwsh tools/validate-ai-governance.ps1`（補助） | PASS | 15.1s | overlay（製品identityハッシュ・監査identity）を含み通過。`active_tasks=0` |

## shared.ps1 check の結果（Windowsローカル）

- コマンド: `pwsh docs/ai/shared/tools/shared.ps1 check -Root .`
- 結果: **PASS（0 fail, 2 warn）**、所要1.6秒、終了コード0。
- 警告一覧:
  1. `TASK_LEGACY_FORMAT`: TASK-020.md が 4.0 前のTASK形式のため検査対象外（凍結履歴。再開時にのみ移行）。→ 想定内（2.x由来の警告）。
  2. `SHARED_ROOT_REQUIRED`: pin identity と pinned Shared policy は未検査（`-SharedRoot` 未指定のため組み込みの秘密パターンで実施）。→ pin照合は `-SharedRoot <Shared checkout>` 付きで別途。
- 完全cloneのローカルでは浅いclone由来の `HISTORY_INCOMPLETE` は出なかった。**Cloud（浅いclone）では出る見込みだが、今回は未実測**。

## verify:launcher の実体（2026-11-29に確認）

- `npm run verify:launcher` = `npm run build:app && node tools/sync-root-launcher.mjs --check`。
- `--check` モードは `dist/index.html` と root `Personal-Finance-Planner.html` の **バイト比較のみ**（`tools/sync-root-launcher.mjs` の実装確認済み）。**ブラウザを要求しない**。今回の実測でも root HTML は不変。
- したがって2026-10-11の「verify:launcher は Windows／Edge／Chrome が要るため Cloud では行えず」趣旨の記述には、実装上の根拠が確認できない（`test:portable` とは異なりブラウザ不使用）。**Cloud での実際の可否（依存導入と vite build の動作）は未実測のまま**で、その確定はユーザー決定（2026-11-29）により本TASKの対象外。ローカル実測で確定したのは「ブラウザ要因ではない」ことまで。

## 補助検査の所見

- `test-task-formats.ps1` は正本TASK-020〜023を実リポジトリの状態でスナップショット検査し、`active_tasks=0` を要求する。これは canonical TASK が誰も着手していない状態の検査であり、canonical TASK を `ACTIVE` にすると（governance validator 本体は「最大1」で許容するが）この検査だけがFAILになる。canonical TASK を着手状態にする場合は tools 側の期待値更新が別途必要（本TASKでは変更しない）。
- `validate-ai-governance.ps1` は overlay（製品identityハッシュ・監査identity）を含めてPASS（TASK-022が記録していた2.x governance由来の既存FAILは、2026-11-29時点の本検査では出ていない）。
- 閉じる時点（ユーザー決定2026-11-29で残工程を対象外とし `status: DONE`）でも両検査を再実行しPASS（`test-task-formats.ps1` 38.6s・62 cases、`validate-ai-governance.ps1` 16.1s・`active_tasks=0`）。

## Cloud環境固有の未実施項目（本TASKでは対象外・ユーザー決定2026-11-29）

1. 許可ホストの実測（github.com / objects.githubusercontent.com / registry.npmjs.org）とallowlistの確認。
2. pwsh（PowerShell 7 linux-x64）の導入手順の実測と所要時間、導入物の置き場所（リポジトリ内/一時領域）。
3. 既定ローカル枝 `work` の存在と改名の要否。
4. Node / npm の版（24が使えるか）。
5. `shared.ps1 check`（浅いclone条件。`HISTORY_INCOMPLETE` の有無）。
6. cloud欄の全コマンドの実測（特に `verify:launcher` の可否と root HTML 不変）。
7. リポジトリ外への書込み可否。

## 所見

- `docs/ai/PROJECT_ADAPTER.psd1` の `CanonicalLocalMain` キーは基準Main時点で現存。値は本書に転記しない（除去・方針決定は別TASK扱い）。
- 本書・REPORT.md に個人情報・実データ・ローカルの絶対パス・秘密は含めない（公開リポジトリ）。
- 本TASKでの製品（`src/**`）・root HTML・依存・固定Shared・adapter・CI・TASK-022 の変更: 無し（`git diff --name-only` で確認）。
