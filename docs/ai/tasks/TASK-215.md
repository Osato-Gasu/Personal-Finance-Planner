---
schema: 1
id: TASK-215
title: "給与からの手取り自動概算の貫通と手取り・給与UIの細部最適化"
kind: fix
status: IN_PROGRESS
mode: strict
risk: high
branch: work/TASK-215
verification: PENDING
runtime: PENDING
ci: 未実施（CI は workflow_dispatch のみ）
shared: a95f6d44aceed52af127d53c4ecb3cdd4f691559
---

# TASK-215｜給与からの手取り自動概算の貫通と手取り・給与UIの細部最適化

- **設計票（正本）**: `REQ-20261229-2033-PFP-01`（READY固定SHA `96e1e0bdce86618c6217a8668527abc084bab4f6`、`docs/ai/tasks/REQ-20261229-2033-PFP-01.md`）。裁定・範囲・受入条件はこの固定版に従い、ここには複製しない。
- **独立設計レビュー**: 再レビューで必須0・任意0（同SHAの evidence に記録）
- **基準 Main SHA**: `4bf05fb8679d9b7c54876546314b05bdf360f827`
- **共通規定読取版・適用版**: `Osato-Gasu/ai-dev-workflow@a95f6d44aceed52af127d53c4ecb3cdd4f691559`（`AGENTS.md`, `RULES.md`）
- **正本モック**: `asset-manager-prototype_20261227.html`（103,497 bytes / MD5 `172847172030947269e770618f92befd`、取得後に一致確認済み）

## 発注条件

- **独立実装レビュー**: 要。推定値の会計的意味、保存値と概算の分離、下流への伝播を変えるため。対象は候補差分全体と同一SHAの証拠。
- **正確さの水準**: 計算・保存・二重計上は厳密に確認する。画面は設計票の R-48 観点ごとに判定する。
- **維持する既存動作**: 保存済みモード・入力値・明示0・その他法定控除、既存の厳密手入力経路、NISA、既存の年齢判定、既存の明示連携、前回の全体レイアウト。
- **配役**: 取りまとめ Claude／実装 Codex `gpt-6.2-sol` High／独立レビュー Codex `gpt-6.3-astra` Medium（読み取り専用の別セッション）。
- **修正の往復**: 最大1回（依頼による固定。共通規定の支援枠は使わない）。1回目の修正は同じ実装役。上限に達したら止めて報告する。
- **許可**: 実装とローカルコミットは実装役。push・PR・Main統合・DONE記録は取りまとめ役。本番配備・D1への書き込みは含まない。

## 着手解釈（実装役が初回変更前に記入）

未記入

## 進行履歴

- 2026-12-29: 番号の重複なし、基準Main・設計票・モックを照合して着手。
