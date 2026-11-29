---
schema: 1
id: TASK-037
title: 別パスの単一HTMLで保存領域が共有される挙動の調査と分離設計
kind: risk
status: DRAFT
mode: strict
risk: high
owner: 未割当
branch: local/TASK-037
touches_paths: ["docs/ai/tasks/TASK-037.md"]
verification: NOT_RUN
runtime: PENDING
ci: NOT_REQUESTED
next_action: 設計の範囲と実施の許可を別途決める
shared:
---

## 切り分け

- TASK-036の基準Mainは `1c6ade29e6ac0dec35ac4f309ae2de64badc88b4`。試験済み候補 `a2ebae52f73045ff8bb701ed013fa1e1d796ad18` の証拠は別のローカル枝 `local/TASK-036` にある。製品・root HTMLは基準と同一。
- WindowsのEdge 158.0.4370.45とChrome 158.0.8127.38の隔離環境で、同じコンテキスト内の別フォルダーA・Bに同一の単一HTMLを置いた。Aで合成費目を保存すると、ファイル選択や復元前にBがそれを表示した（Aの費目はBに0件の期待に対して1件）。Chromeは追加ケース個別診断で再現。
- [現行設計](../../product/ARCHITECTURE.md)は同一パスの保存再利用を定め、パス変更時に保存領域が変わる可能性を案内する。TASK-036は別パス分離を求めるため、既存データを保護しながらこの動作を保証できるか、合格条件と対応を本候補で切り分けて検討する。製品へは未着手で、実装・push・統合の許可をこの調査票から引き継がない。

## 別途合意する設計・確認

- 既存の保存と別パスのデータを混同しない方法、既存利用者のデータを消去・上書き・黙って切り離さずに扱う方針、対応するWindowsブラウザーの範囲を整理する。計算式やバックアップ互換性の変更は前提にしない。
- 承認された対応後、TASK-036が求める同一隔離ブラウザー内の別パス、不変の試験条件、実ダウンロードのプレビュー・取消・明示復元、A/Bの再読込とAの不変、既存試験を検証し、同一候補で独立レビューを受ける。
