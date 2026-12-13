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
touches_paths: ["docs/ai/PRODUCT_IDENTITIES.yml","docs/product/ARCHITECTURE.md","vite.config.ts","package.json","package-lock.json","index.html","public/**","src/app/**","tools/**","tests/**","Personal-Finance-Planner.html","docs/ai/tasks/TASK-109.md"]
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

## 着手解釈

- 固定版 fc0e81f966369a2a24e93e3e0b961743e1d4bc27 と基準 Main 81fd3b7338d796b5f1a69b26412fee34b51c8e99 の設計・本票は一致。共通 AGENTS.md・RULES.md 読取／適用 fcf101cef223f1fb8041ccb07c7eaf5b13022f60。担当セッション方式（GPT-6.3 Astra／Medium、初回、自力修正1回後はDEV-03の支援順）。当担当に109の実装・両枝push・PR・合格時のMain統合および独立レビュー起動の依頼あり。起動・保存・キャッシュの境界は試験済みSHAで別の読み取り専用Astra／Mediumが確認する。
- 旧入口と保存先を維持し、別ビルドの静的資産だけで再起動できるようにする。認証未成立での表示禁止、合成の確定分だけの明示保存と消去、更新不能、静的更新時の保全をWindows VMの隔離ブラウザーで旧HTMLの保存・再表示・外部通信なしと対照する。通常バッジと本人試用はuser_trial。実データ・配備・後続は扱わない。
- 登録ルート内でGit管理先と空きを確認。当担当専用 work 領域の TASK-109/checkout、tmp、evidence を使用し、統合後は差分・使用状況を確認して再生成可能な専用資材だけ撤収する。
- 設計書の更新で既存検査のバイト照合が不一致となるため、付随する製品識別台帳の architecture_sha256 のみ同期する。検査条件は維持。ローカルWindows VMの起動容量条件を満たさないため、既存の候補指定CIのWindows VMで両入口を確認する。
