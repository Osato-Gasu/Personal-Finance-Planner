---
schema: 1
id: TASK-109
title: "既存ViteからWeb SPAとPWAの入口を分ける"
kind: feature
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-109
touches_paths: ["docs/ai/PRODUCT_IDENTITIES.yml","docs/product/ARCHITECTURE.md","vite.config.ts","package.json","package-lock.json","index.html","public/**","src/app/**","tools/**","tests/**","Personal-Finance-Planner.html","docs/ai/tasks/TASK-109.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジ確認と本人試用を後確認"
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

## 実装・判定と統合（2026-12-13）

- 初回 c7f4b6fadf4d3958e26b93013c81b22159cdbb70、TASK-114取込 1ec58538157635076020009cf2aab9fc79fae254 は切断再読込でオンライン判定となり不合格。同一の不具合として扱った。自力修正 6ed6acaac9ad63e1e4b3f2662604defe6d8bc647 は試験合格、独立レビューでキャッシュ起動時の認証確認前の一時表示が必須1件、遅延応答試験が任意1件。統合せず停止。
- 継続指示により支援第1枠（GPT-6.3 Astra／Medium、隔離差分）を手配。当担当が取り込み、29147eca4a4badbacb1319477f79f468728dbadb で対象77件・全体967件・Windows VM合格。修正前に応答待ちで合成残高と同期日時の描画を検出。修正後は再描画イベントを含め遅延403・503の応答前後で表示なし、403で消去、503で非表示のまま保持を確認。指定の codex exec（読み取り専用・ephemeral、別の GPT-6.3 Astra／Medium）の独立再レビューで両指摘解消、必須0件・任意0件。支援残り4枠、追加使用なし。
- TASK-115統合済み Main 1e12a97c4f34aae7c226fca83526e593e5d08808 を取り込んだ最終候補 829af743ba480c7a79d5dfc87e8c002736ba2830 をpush。取込前後の各基準からのバイナリを含む差分が一致し、再レビュー判定を維持。共通 AGENTS.md・RULES.md は適用版 fcf101cef223f1fb8041ccb07c7eaf5b13022f60、統合時読取版 273974f040377e0ac887bcc150b49d35154a4487 で両文書の内容は同一。
- 最終候補の対象4ファイル77件、全体45ファイル974件、制度77件、NISA68件、iDeCo86件、総合28件、型・lint・書式・旧HTML鮮度・Webと合成ビルド・ガバナンス・差分・Windows VM Web試験は各終了0。端末の空き回復後は隔離Windows VMでも実施。ハッシュ照合済みのEdgeでSPAの再読込、manifest・アイコン・静的キャッシュ、初回切断と有効化後の最終同期・閲覧専用、更新・予約なし、静的更新時の保持、無効化・サインアウト・拒否・判定待ちを確認。通常Webで副本は許可しない。[候補指定CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49096992209) も成功。旧file://の保存・再表示を含む6画面で実行時外部通信・コンソールエラー・画面エラー各0。旧HTMLとdistのSHA-256は 7f87d1f9e71939c318a2f56b1c39d9a00e947b659cf9863e15854b13c58b1b8a。証拠は候補SHA別の results.txt、vm.log、ci.log、再レビュー対象の review.txt。
- [製品PR #172](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/172) を b52eedd3cd0bc0b4adbdbe12666c1f0f45e1d067 でMain統合。候補と統合版のtreeは f39b6e94b441e9cd6ea8f279bbc1c6b5cb58469d で一致。統合後も対象77件・全体974件・旧HTML鮮度・差分は各終了0。DONEは本票のみで製品判定を再利用。通常バッジ確認・本人試用は依頼どおり user_trial。実データ・Cloudflare資源・配備・後続TASKは扱っていない。
