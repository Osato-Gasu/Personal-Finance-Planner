---
schema: 1
id: TASK-214
title: "v23既存データの計算連鎖と全8タブのUI劣化を修正"
kind: fix
status: DONE
mode: strict
risk: high
branch: review/TASK-214
verification: PASS
runtime: PASS
ci: 免除（CI は workflow_dispatch のみ。ノートPC代替レーンで全13コマンド・単体1,832/1,832・Edge64画面・R-48全員比較を実測済み）
shared: a95f6d44aceed52af127d53c4ecb3cdd4f691559
---

# TASK-214｜v23既存データの計算連鎖と全8タブのUI劣化を修正

- **設計票（正本）**: `REQ-20261229-1803-PFP-01`（READY固定SHA `043d1d45bca04b4e3f55d2cf4c7f1c2fedc04abf`）
- **基準 Main SHA**: `850d05e31c79cffdef9bcf8c8a9796d30595328e`
- **共通規定読取版**: `Osato-Gasu/ai-dev-workflow@a95f6d44aceed52af127d53c4ecb3cdd4f691559`（`AGENTS.md`, `RULES.md`）
- **正本モック**: `asset-manager-prototype_20261227.html`（103,497 bytes / MD5 `172847172030947269e770618f92befd` / SHA-256 `6794e388f721cb5367319157d288bf377e7219a9cd86e4ffc9358b6e30d179e5`）
- **画面参照モック画像**: `de644532b15fd060a42cd46b3575b473d9873d1d` の `docs/ai/evidence/TASK-209/mock-*.jpg`（全8タブ×PC/390、16枚）
- **試験レーン**: 自宅PC（`DESKTOP-D7MSJQ0`）オフラインのため、ノートPC（`DESKTOP-R3V088N`）へ自動振り替えで実施。

## 配役と進行履歴

- **取りまとめ役**: Antigravity（Gemini Neon）
- **実装担当**: Codex `gpt-6.2-sol` / High / `full-access`
- **独立レビュー**: Codex `gpt-6.3-astra` / Medium / `full-access`（読み取り専用）
- **候補1（`e4ff46017cac8e1a0e06ea065ffb77fb69e1a0c5`）**: Step 1→Step 2 実装・全13コマンド合格（単体83ファイル・1,827件）・R-48全16組比較完了。独立レビューで実害あり1件（既存家計入力あり・給与未登録の既存台帳に初期給与モデルが適用される問題）を検出、1回目差し戻し。
- **候補2（`d102a794f988f2732857bae5cd0a63f08b8e389e`）**: 初期給与モデルの適用を初期台帳に限定し、正対照（生年月日のみ初期台帳）と負対照（生活費185,000円保存済み・給与未登録）を追加。全13コマンド終了コード0（単体83ファイル・1,832件、Edge 4テーマ×64画面・赤字警告2幅）、新規独立再レビュー（Astra/Medium）で**合格（実害0件）**。
- **Main 統合**: PR #321（`review/TASK-214` → `main`）をマージ。統合SHA `863c60fa34548f7e21392f672fb7a85a28c0c7ba`。
- **統合後スモーク**: `main` `863c60fa` で `npm run typecheck`・`npm run verify:launcher`（520,976 bytes PASS）・`npm run build:sync` すべて終了コード0。

## 未確認・後続分離

- **本番配備**: 実施済み。対象 Main `b161795a`（`origin/main` 先頭、統合SHA `863c60fa`）。配備前の現行 100% は `e8440b3d-d954-49cb-b354-670e4cfb2370`。新 Version ID `ec19d6bb-b49c-49df-a619-a9f9e38ca324`（100%、`e8440b3d` と異なる）。`wrangler deploy --config wrangler-production.toml` 終了コード0。配備前D1バックアップ（`wrangler d1 export pfp-owner-20261215 --remote` 終了コード0、64,326バイト、利用者 Documents 配下 `pfp-backups/TASK-214-predeploy-b161795-20261229/backup.sql`）。主要ルート（`/`・`/index.html`・`/sw.js`・`/manifest.webmanifest`・`/api/health`・`/api/state`）は直接 302 → Cloudflare Access サインイン画面 200。アプリ本体の認証後スモークは Access 保護のためこの環境から未確認。
- **iPhone Safari 実機確認**: 未確認（本人試用の後確認として分離。Edge 390px エミュレーションは実機確認と混同しない）。
