---
schema: 1
id: TASK-109
title: "既存ViteからWeb SPAとPWAの入口を分ける"
kind: feature
status: READY
mode: strict
risk: high
owner:
branch: work/TASK-109
touches_paths: ["docs/product/ARCHITECTURE.md","vite.config.ts","package.json","package-lock.json","index.html","public/**","src/app/**","tools/**","tests/**","Personal-Finance-Planner.html","docs/ai/tasks/TASK-109.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "TASK-108 の統合後に運航が着手GOを確認"
shared:
---

# TASK-109｜既存ViteからWeb SPAとPWAの入口を分ける

- 固定設計・許可・運用・端末と試験枠：[共通設計](../design/savings-and-web-20261213.md)。設計基点 `224dc6f27ee73492a2b8e093eee416fa81d2c8f0`、共通読取・適用版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60`。依存：[TASK-108](TASK-108.md) の統合成果。本記録は実装着手・発注ではない。
- 既存Vite／単一HTMLビルドとWeb向け標準SPA成果物を別に出し、既存npm build・バッジ・配布HTMLの鮮度契約を維持。Webはmanifest・サービスワーカー・再読み込みでの正規入口。静的シェルと明示有効化した閲覧副本を分ける。合成アダプターで既定オフ／有効化／最終確定表示／閲覧のみ／解除・消去の挙動を備える。認証成功が確認できない本番相当経路では副本を許可しない。
- ARCHITECTUREにWeb向けビルドとローカル単一HTMLの区分を反映し、従来の通常入口を変更しない。
- VMでSPAルート、再読込、インストール可能な配信形、オフライン初回と有効化後の読み取り専用、更新・予約なし、静的更新で保存データを消さないことを確認。旧file://成果物で通常保存・再表示・runtime外部通信なしを対照。AccessとiPhone実機の成立は110。独立実装レビュー：要（起動・保存とキャッシュの境界）。
