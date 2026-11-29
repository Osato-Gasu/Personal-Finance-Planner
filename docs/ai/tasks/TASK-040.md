---
schema: 1
id: TASK-040
title: 依存監査の棚卸しと配布影響の記録
kind: chore
status: DONE
mode: direct
risk: low
owner: ローカルAgent（OpenCode・GLM-5.3-Flash、単独実装・進行）
branch: local/TASK-040
touches_paths: ["docs/ai/tasks/TASK-040.md", "docs/ai/reports/TASK-040/**"]
verification: PASS
runtime: NOT_REQUIRED
ci: NOT_NEEDED
next_action: なし。依存更新は別TASKとし、着手時にレビュー要否を再判定する
shared:
---

## 着手条件

- GitHub Mainと取得SHAは `277a730ac0bfe1e869732192bc1a8d779236581a` で一致（`git ls-remote origin refs/heads/main`）。ユーザー指定の確認時点Mainと同じSHA。最新MainのAGENTS・PROJECT・BACKLOG（製品TASK候補なし・進捗テーブル空）・TASK-032〜039（いずれも`status: DONE`）・作業状態（`git status`・`git worktree list`）・ローカル／リモート枝・PR（29件すべてMERGED、開いているPRなし）を照合し、TASK-040の登録・稼働・PR・適格な既存実行がないため採番した。
- **重複採番の確認。** 専用の依存監査棚卸しTASKは存在しない。TASK-032（手動CIのAction更新）とTASK-033（共通規定反映）の記録に監査件数（中11・高3）の従属記録があるのみ。TASK-034は履歴上未使用、TASK-036はMainに文書がなく `local/TASK-036` 枝の打ち切り調査としてTASK-037の記録から参照される（読取りのみ）。052番台以降の既存TASKは変更しない。
- [ローカルCodexの新規開発](../PROJECT.md#ローカルcodexの新規開発)の単独方式。[版の確認と再開・引継ぎ](../PROJECT.md#版の確認と再開・引継ぎ)を適用。共通規定の固定参照は `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` を参照のみで維持。共通側の最新Main `4e1a7a56ab61ace50f4f8a791ea95d5147d468f3` を`git ls-remote`で確認したが、参照の差し替え・適用版の変更はしない。直接適用・Shared claim・Cloudは使用しない。
- 基準Main `277a730` から本TASK専用の隔離worktreeで `local/TASK-040` を作成。ローカルmain・既存枝・他のworktree・ユーザーの差分は動かさない。
- **単独実装。独立実装レビュー不要（ユーザー指定）。** 監査の棚卸しと記録のみで、製品・依存・ビルド・CIを変えない。依存更新は別TASKとして着手時にレビュー要否を再判定する。本TASKで製品変更が必要になった場合は本TASKに混ぜない。
- ユーザー許可（渡し文の時点で有効）: 棚卸しと記録作成、隔離検証、専用枝push、記録のみの通常PR作成、Main統合、統合後確認、片付け、完了記録。範囲は新規TASKと報告のみ。脆弱性の攻撃再現、`npm audit fix`、版更新、実プロファイル・実データ、CI起動、公開は対象外。枝削除は規定と許可が揃う場合に限る。

## Requirements

- 隔離作業領域で対象SHA・lockfile・Node/npm版・監査日を記録し、現在の依存監査（`npm audit`）を採取する。`npm ci` は依存導入の既定コマンドで、lockfileを変えない。
- 同じ警告を二重計上せず、npm監査の件数の単位（ツリー上の位置）と個別advisory（GHSA）を区別して記録する。各項目の依存経路と出典（advisory URL）を示す。
- 各項目を「配布HTMLに含まれる／開発・ビルド・CI限定／判定不能」に分類する。分類はビルド出力または依存経路の根拠で行い、devDependenciesにあることだけで配布外と見なさない。
- 修正要否・推奨順・未確認を記録する。依存更新は本TASKで実施せず、別TASKの着手時にレビュー要否を再判定する。
- 製品（`src/**`）、root HTML（`Personal-Finance-Planner.html`）、依存（`package.json`・`package-lock.json`）、試験、CI、固定文書（AGENTS.md・docs/ai/PROJECT.md・`docs/product/**`）、既存TASK・履歴を変更しない。`npm audit fix`・版更新・攻撃再現・実プロファイル・実データ・CI起動・公開を行わない。

## Acceptance

- 監査の採取条件（SHA・lockfile・Node/npm・監査日）と結果が `docs/ai/reports/TASK-040/` に記録・保存されていること（JSON・検査証跡つき）。
- 配布HTMLへの影響が依存経路とビルド出力の根拠つきで判定されていること。判定不能項目があれば明示すること。
- 製品・依存・配布HTML・CI・規定が無変更であることを `git diff --name-only <基準SHA>` と `git diff --check` で確認すること。front matter `merge_check`（typecheck・lint・format:check・test・`verify:launcher`・`git diff --check`）がPASSすること。
- Project所定の文書検査（両PowerShellの `tools/validate-ai-governance.ps1`）がPASSし、文書だけの通常PRでMainに統合されていること。統合後、Mainから本報告へ辿れること。

## 対象外

- 脆弱性の攻撃再現・実証、`npm audit fix`、依存の版更新、CI起動（dispatch）、公開・配布、release・tag。
- 実プロファイル・実データの操作、実ブラウザーでの画面確認、正式な製品起動・ブラウザー試用（記録だけの変更のため非該当）。
- 製品・保存仕様・試験・CI定義・固定文書・既存TASK（TASK-032〜039）・固定参照（共通規定 `02ea87a2`）・他の枝・他のworktreeの変更。

## AIによるローカル確認

- 監査採取: `npm audit`（要約）と `npm audit --json`（`docs/ai/reports/TASK-040/npm-audit-2026-11-29.json`）。依存経路は `npm ls` の実測ツリーで確認。
- 配布影響: `package.json` の実行時 `dependencies` の不在、`src/**` のbare importゼロ、配布HTMLの10語トークン照合0件、`verify:launcher` の鮮度PASS（配布HTMLが現行srcの再ビルドとバイト一致することの根拠）。
- 不変確認: `git diff --name-only <基準SHA>`（記録文書のみ）、`git diff --check`、merge_check全体。
- 文書検査: 両PowerShellの `tools/validate-ai-governance.ps1`。

## 判断した点

- 配布影響の判定は「devDependenciesだから配布外」にしない方針に従い、依存経路（`npm ls`）・srcのimport照合・配布HTMLのトークン照合・鮮度PASSの4点で判定した。判定不能0件。
- npm監査の14件はツリー上の位置の件数（直接5＋間接9）で、個別advisoryは13件。二重計上を避けるため単位を区別して記録した。
- launch-editor冠の3 advisoryはnpm監査DBがvite本体に紐づけて報告するもので、lockfileにlaunch-editorは不在。紐づけ理由は未確認として記録した。
- 記録方式はTASK-038/039の「記録のみ・通常PR1本」の前例に合わせた。証拠（JSON・検査証跡）はTASK-032の前例どおり `docs/ai/reports/` 配下に保存する（TASK-039は証拠が不要だったため新設しなかった。本TASKは必要なため新設）。
- 採番はTASK-040。TASK-032/033の監査記録は従属記録で、専用の棚卸しTASKは未存在。

## 履歴

- 2026-11-29 ユーザーの渡し文で単独採番。基準 `277a730` から隔離worktreeで `local/TASK-040` を作成。監査採取（20:55 JST）と検査を完了し、本記録と報告・証拠を固定。

## 完了

- 変更は `docs/ai/tasks/TASK-040.md` と `docs/ai/reports/TASK-040/`（REPORT.md・npm-audit-2026-11-29.json・verification.txt）のみ（`git diff --name-only 277a730ac0bfe1e869732192bc1a8d779236581a` で確認）。`git diff --check` は空。
- 現行件数: **14件（moderate 11／high 3）**。TASK-032（2026-11-29）と同件数。`package.json`・`package-lock.json` は TASK-032候補 `0bc0e963` と完全一致（依存不変）。個別advisoryは13件（vite 6・brace-expansion 3・source-map-js 1・minimatch 1・@vitest/mocker 2）。
- 配布HTMLへの影響: **0件**。14件すべて「開発・ビルド・CI限定」。根拠: 実行時 `dependencies` の不在、srcのbare importゼロ、配布HTML（blob `b03b32ce`、322,314バイト・鮮度PASS）の10語トークン照合0件、advisory対象機能がfile://単一HTML製品に不在。判定不能0件。
- merge_check（Node 24.19.0／npm 11.17.0／Windows）: `npm ci` PASS（lockfile不変）→ typecheck PASS → lint PASS → format:check PASS → test PASS（28 files・610 tests）→ `verify:launcher` PASS（322,314バイト）→ `git diff --check` PASS。
- 文書検査: `tools/validate-ai-governance.ps1` をPowerShell 7.7.0とWindows PowerShell 5.1の両方でPASS。
- 非該当の記録: 正式な製品起動・ブラウザー試用・手動CIは、記録だけの変更のため未実施（非該当）。`npm audit fix`・版更新・攻撃再現・実プロファイル・実データ・CI dispatch・公開は禁止のため未実施。製品・root HTML・依存・試験・CI・固定文書・既存TASK・固定参照は無変更（差分検査で確認）。
- 修正要否: 製品の緊急修正は不要（配布影響0件）。依存更新は別TASKで着手時にレビュー要否を再判定する。推奨順と未確認は[報告](../reports/TASK-040/REPORT.md)に記録。
- 本TASK記録と報告・証拠を文書だけの通常PR [#30](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/30) でMainに統合する。統合後、Mainの本TASK記録から報告へ辿れることを確認し、本TASKの専用作業領域（worktreeとローカル枝 `local/TASK-040`）だけを片付ける。リモートの作業枝は既存TASKの前例どおり保持する。
