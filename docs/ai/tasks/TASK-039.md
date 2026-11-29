---
schema: 1
id: TASK-039
title: 単一HTMLの移動・改名後に保存が見えないときのREADME案内
kind: chore
status: DONE
mode: direct
risk: low
owner: ローカルClaude（単独実装・進行）
branch: local/TASK-039
touches_paths: ["README.md", "docs/ai/tasks/TASK-039.md"]
verification: PASS
runtime: NOT_REQUIRED
ci: NOT_NEEDED
next_action: なし
shared:
---

## 着手条件

- GitHub Mainと取得SHAは `796e1e21fb94bbebc788ec546a0705143d7c9774` で一致（`git ls-remote origin refs/heads/main`）。調査時点のMain指定と同じSHA。最新MainのAGENTS・PROJECT・BACKLOG・TASK-037/038（いずれも`status: DONE`）・README・[FILE_STORAGE.md](../../product/FILE_STORAGE.md)・作業状態（`git status`・`git worktree list`）・ローカル／リモート枝・PR（開いているPRなし）を照合し、TASK-039の登録・稼働・PR・適格な既存実行がないため採番した。`local/TASK-036`〜`038`と既存のworktreeは読取りのみ。
- [ローカルCodexの新規開発](../PROJECT.md#ローカルcodexの新規開発)の単独方式。[版の確認と再開・引継ぎ](../PROJECT.md#版の確認と再開・引継ぎ)を適用。共通参照は `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` のAGENTS.mdとRULES.mdを参照のみ。直接適用・Shared claim・Cloudは使用しない。
- 基準Main `796e1e21fb94bbebc788ec546a0705143d7c9774` から `git switch -c local/TASK-039` でローカル作業枝を作成。ローカルmain・既存枝・worktree・ユーザーの差分は動かさない。
- **単独実装。独立実装レビュー不要。** READMEと本TASK記録のみを変更し、保存・復元の仕様と実装、試験、CIは無変更。製品変更が必要になった場合は本TASKに混ぜず、別TASKとしてレビュー要否を判断する。
- ユーザー許可（渡し文の時点で有効）: 対象文書・TASK記録の作成と修正、文書検査、専用枝push、通常PR、必要な条件が揃った後のMain統合、統合後のリンク確認、証拠保存・専用資源の片付け・完了記録。公開、CI起動、製品修正、実プロファイル・実データ操作、他の枝や作業領域の変更は対象外。

## Requirements

- READMEの既存の保存説明に短く追記する。
  - 移動・改名前は、元の場所で「JSONバックアップを保存」→新しい場所でJSONを選んで検証結果を確認（プレビュー）→「確認して復元」。取消・拒否では保存は変わらない。
  - すでに移動して空で開く場合、まず同じbrowser・同じprofileでHTMLを元と同じfile URLから開けるか確認する。元の保存を確認できたらJSONを保存し、新しい場所へ明示復元する。元のURLで開けない、元の状態が読めない、既存バックアップがない場合は復元を保証しない。別の場所で初期化・上書きして解決した扱いにしない。
  - 「この場所に引き継ぐ」は旧共通データ向けの初回手順で、移動・改名時の自動同期ではない。
- 操作名は設定画面の実装と一致させる（基準Mainで確認済み）: 「JSONバックアップを保存」=`src/modules/settings/settings-view.ts`、「確認して復元」=同file、「この場所に引き継ぐ」=`src/app/app.ts`。
- 細かな保存契約は[FILE_STORAGE.md](../../product/FILE_STORAGE.md)へ相対リンクし、READMEに複製しない。ローカルのみ・オフライン・配布対象外の既存記述は維持する。
- 同じ案内の重複、旧・新の手順混同がないこと。旧共通キーによる自動ロード・自動移行の手順はREADMEへ戻さない（`file://` 起動経路ではFILE_STORAGE.mdに置き換わっている）。
- TASK-038のCI起動・ブラウザー操作（Governance CIのdispatch、`npm run test:portable`）は今回繰り返さず非該当として記録する。文書だけの変更でCIは起動しない（`ci_skip_paths` は README.md と `docs/**` を含む）。
- 製品（`src/**`）、root HTML（`Personal-Finance-Planner.html`）、依存（`package.json`・`package-lock.json`）、試験、CI、固定文書（AGENTS.md・docs/ai/PROJECT.md・`docs/product/**`）、TASK-036/037/038の記録を変更しない。

## Acceptance

- READMEにFILE_STORAGE.mdへの相対リンクがあり、変更後のMainからリンク先が辿れること。
- 変更はREADME.mdと本TASK記録のみで（`git diff --name-only` で確認）、`git diff --check` が通ること。
- front matter `merge_check`（typecheck・lint・format:check・test・`verify:launcher`・`git diff --check`）がPASSし、root HTMLとpackage-lock.jsonが不変であること。

## 対象外

- 製品・保存仕様・FILE_STORAGE.md・試験・CI定義・固定文書・既存TASK（TASK-036/037/038）の変更。
- TASK-038のGovernance CIの再起動、`npm run test:portable`、実プロファイル・実データでの保存・復元、ブラウザーでの画面確認。
- 公開・配布、release・tag、他の枝・worktree・設定の変更。

## AIによるローカル確認

- 相対リンクと参照整合: READMEの保存説明から `docs/product/FILE_STORAGE.md` が存在し、READMEの `docs/product/**` 既存リンクも解決すること。
- 差分: `git diff --name-only <基準SHA>` が README.md と docs/ai/tasks/TASK-039.md のみ、`git diff --check` が空であること。
- merge_check のコマンド群をローカル実行し結果を記録する。`verify:launcher` でroot HTMLの不変を確認する。
- 設定画面の3操作名が実装と一致することを `git grep` で確認する。

## 判断した点

- TASK記録はTASK-038の前例（記録のみ・通常PR1本）に合わせ、`docs/ai/reports/` の新設はしない。
- READMEの言い回しは既存段落の語彙（browser・folder・file）に合わせる。既存の保存・復元の2文は内容を保ったまま前段に残し、同じ案内を複製しない。
- `kind: chore`（ひな形の有効値）。LOWリスクの文書変更のため `mode: direct`。

## 履歴

- 2026-11-29 ユーザーの渡し文で単独採番。基準 `796e1e21` から `local/TASK-039` を作成。README変更と本記録を固定。

## 完了

- 変更は README.md と本TASK記録のみ（`git diff --name-only 796e1e21fb94bbebc788ec546a0705143d7c9774` で確認）。`git diff --check` は空。
- READMEに移動・改名時の保存案内を追記した。既存の保存・復元の説明は語彙を保って統合し、同じ案内の複製なし。旧共通キーの自動ロード・自動移行の手順は戻していない。操作名は設定画面の実装と一致（「JSONバックアップを保存」=`src/modules/settings/settings-view.ts` 181行目、「確認して復元」=同file 325行目、「この場所に引き継ぐ」=`src/app/app.ts` 118行目。基準Mainで確認）。細かな保存契約は docs/product/FILE_STORAGE.md へ相対リンクし、READMEへの複製なし。ローカルのみ・オフライン・配布対象外の既存記述は未変更。
- merge_check の実行結果（Node 24.19.0 / npm 11.17.0 / Windows）: `npm ci` PASS（package-lock.json・package.json 不変）→ `typecheck` PASS → `lint` PASS → `format:check` PASS → `test` PASS（28 files・610 tests）→ `verify:launcher` PASS（`launcher freshness: PASS`、root HTML `Personal-Finance-Planner.html` 不変）→ `git diff --check` PASS。
- 非該当の記録: TASK-038のGovernance CI再起動・`npm run test:portable`・実プロファイル／実データでの保存・復元・ブラウザー画面確認は、文書だけの変更のため未実施（非該当）。TASK-037/038の試験結果は参照のみ。製品・root HTML・依存・試験・CI・固定文書（AGENTS.md・docs/ai/PROJECT.md・`docs/product/**`）・TASK-036/037/038の記録は無変更（差分検査で確認）。
- 本TASK記録とREADMEの変更を文書だけの通常PR [#29](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/29) でMainに統合する。統合後、MainのREADMEから [FILE_STORAGE.md](../../product/FILE_STORAGE.md) が辿れることを確認し、今回の専用作業領域（`local/TASK-039` のローカル枝）だけを片付ける。リモートの作業枝は既存のTASKの前例どおり保持する。
