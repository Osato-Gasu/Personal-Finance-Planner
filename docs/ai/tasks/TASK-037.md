---
schema: 1
id: TASK-037
title: 別パスの単一HTMLで保存領域が共有される挙動の調査と分離設計
kind: risk
status: DRAFT
mode: strict
risk: high
owner: ローカルCodex（単独調査・設計のみ）
branch: local/TASK-037
touches_paths: ["docs/ai/tasks/TASK-037.md", "docs/ai/reports/TASK-037/**"]
verification: NOT_RUN
runtime: PENDING
ci: NOT_REQUESTED
next_action: 独立設計レビューと本人の設計判断
shared:
---

## 切り分け

- TASK-036の基準Mainは `1c6ade29e6ac0dec35ac4f309ae2de64badc88b4`。試験済み候補 `a2ebae52f73045ff8bb701ed013fa1e1d796ad18` の証拠は別のローカル枝 `local/TASK-036` にある。製品・root HTMLは基準と同一。
- WindowsのEdge 158.0.4370.45とChrome 158.0.8127.38の隔離環境で、同じコンテキスト内の別フォルダーA・Bに同一の単一HTMLを置いた。Aで合成費目を保存すると、ファイル選択や復元前にBがそれを表示した（Aの費目はBに0件の期待に対して1件）。Chromeは追加ケース個別診断で再現。
- [現行設計](../../product/ARCHITECTURE.md)は同一パスの保存再利用を定め、パス変更時に保存領域が変わる可能性を案内する。TASK-036は別パス分離を求めるため、既存データを保護しながらこの動作を保証できるか、合格条件と対応を本候補で切り分けて検討する。製品へは未着手で、実装・push・統合の許可をこの調査票から引き継がない。

## 別途合意する設計・確認

- 既存の保存と別パスのデータを混同しない方法、既存利用者のデータを消去・上書き・黙って切り離さずに扱う方針、対応するWindowsブラウザーの範囲を整理する。計算式やバックアップ互換性の変更は前提にしない。
- 承認された対応後、TASK-036が求める同一隔離ブラウザー内の別パス、不変の試験条件、実ダウンロードのプレビュー・取消・明示復元、A/Bの再読込とAの不変、既存試験を検証し、同一候補で独立レビューを受ける。

## 今回の設計調査

- DRAFT `9b66f841d4d870ea5d7e92674bae34875764e53b` から既存の枝 `local/TASK-037` を使用。TASK-036とその記録 `af1d9c38c17bcb566242bdca4d75b10350d64a1f`、試験済み候補 `a2ebae52f73045ff8bb701ed013fa1e1d796ad18` は読取りのみ。開始時にMain、取得SHA、AGENTS・PROJECT・TASK・BACKLOG、両枝、worktree、PR、見える範囲の稼働／Actionsを照合し、重複なし。
- [ローカルCodexの新規開発](../PROJECT.md#ローカルcodexの新規開発)の単独方式。共通規定の参照版は `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f`。直接適用・Shared claimはしない。[版の確認と再開・引継ぎ](../PROJECT.md#版の確認と再開引継ぎ)を適用する。
- 許可はローカルの読取、合成データのみの隔離調査、TASK-037の設計案・証拠のローカル記録、今回の専用資源の片付け。製品実装、保存仕様の確定、実プロファイル・実データ、旧TASK変更、push・PR・Main統合・CI起動・公開・設定変更は不可。
- **独立設計レビュー必須。** 進行・設計から独立した読み取り専用の別担当へ、切り分けと設計案を渡す。今回の独立実装レビューは製品差分がないため非該当。後続の同一試験済み候補SHAとデータ保全の検証証拠には独立実装レビューが必須。
- [Windows実測と原因の切り分け](../reports/TASK-037/EVIDENCE.md)と[保存先・移行・受入の比較案](../reports/TASK-037/DESIGN.md)を参照。設計は未確定。
