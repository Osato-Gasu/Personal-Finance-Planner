---
schema: 1
id: TASK-023
title: 新規開発のローカルCodex経路への移行
kind: chore
status: BLOCKED
mode: strict
risk: normal
owner: ローカルCodex（進行）
branch: local/TASK-023
touches_paths: ["AGENTS.md", "docs/ai/PROJECT.md", "docs/ai/tasks/TASK-023.md"]
verification: NOT_RUN
runtime: NOT_REQUIRED
ci: NOT_NEEDED
next_action: 別のローカルCodexに実装を委任できる経路と起動許可を確認する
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

- 実装・関連検証・ローカルコミットのみ可。push（Shared claimを含む）、PR、Main統合は不可。
- 製品コード・計算・保存形式・root HTML・実データ・依存・CI・GitHub権限・OS・設定は変更しない。
- TASK-021/022の実装・移行・完了処理は行わない。CIと製品実機試用は対象外。

## 着手時の照合

- 基準Main `d349bb7c0958eb5a568ae0dc2218063f033ffdbc`。TASK-023の記録・同番号の作業枝・該当PRの重複なし。
- 旧Sharedは `4.0.0-rc.2` / `3fd6da1bd021b64891e716030e0217c4dc27f663` のまま。
- `Osato-Gasu/ai-dev-workflow` のMain `ed43e24f4381e0fa345ef65d799c033481c9fb2d` から同一SHAのAGENTS.mdとRULES.mdを照合。
- 2026-11-29、claimを行わず照合済みMainからローカル作業枝を作成。移行TASKの実装担当の別起動許可は確認中。読み取り専用レビューは依頼で明示。

## 基準Main相当のローカル検査（移行候補の判定ではない）

- PASS: Sharedチェック（固定版のリポジトリ・コミット・版を照合、旧形式TASK-020の警告1）、完了補助のシミュレーション37件、旧TASK一覧HTML契約28件。
- PASS: npm ci、typecheck、lint、format:check、test（27ファイル・603件）、verify:launcher（root HTMLの前後SHA-256一致）。
- 既存FAIL: project overlay（英語マーカー4件）、TASK-020境界（既存の .claude/skills/ci/SKILL.md の差分）、旧governance（TASK-021/022の旧形式非互換）、Shared 2 bootstrap（固定版が数値のみのsemverではない）、SharedSync契約（exact env target）、旧governance契約（既存一覧HTMLが古い）。これらの修正は対象外。
- 候補は未作成。3経路の検証・別セッション起動と再開・独立レビューは未実施。実装委任の起動許可が確定していないため、単独・Cloudへの切替は行わない。
