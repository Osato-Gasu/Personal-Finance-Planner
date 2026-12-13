---
schema: 1
id: TASK-110
title: "Workers・D1・Accessの本人専用同期を接続する"
kind: feature
status: READY
mode: strict
risk: critical
owner:
branch: work/TASK-110
touches_paths: ["worker/**","src/**","public/**","tests/**","tools/**","wrangler.*","package.json","package-lock.json","Personal-Finance-Planner.html","docs/product/**","docs/ai/PROJECT.md","docs/ai/tasks/TASK-110.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "TASK-109 の統合後に運航が着手GOを確認"
shared:
---

# TASK-110｜Workers・D1・Accessの本人専用同期を接続する

- 固定設計・許可・運用・端末と試験枠：[共通設計](../design/savings-and-web-20261213.md)。設計基点 `224dc6f27ee73492a2b8e093eee416fa81d2c8f0`、共通読取・適用版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60`。依存：[TASK-109](TASK-109.md) の統合成果。本記録は実装着手・発注ではない。
- 同一オリジン、本人限定Access＋Worker側JWT、D1全体JSON＋revision・直近30世代・復元を共通仕様どおり実装。本番の一般公開はしない。資源・シークレット・iPhone試験と切替は共通の明示許可に従う。試験で平文の実家計を利用せず、候補と隔離環境を識別して証拠化。
- 合成のPC⇄iPhoneで双方向の保存と再読込、同一revision競合は一方だけ確定／他方409・本体と履歴無変更、切断再読込、履歴30件・復元でrevision前進、サイズ超過時は元のまま、本人以外／無効な認証ではデータを返さないことを確認。初回選択→照合→明示の一度の取込で既存データ・月末履歴を保持。通常JSON／完全アーカイブの差・再取込拒否・旧元データの保全を対照。実切替を行わず、運航が一方向の切替を行ったあとの通常入口がWebを指し、旧バッジ側から通常編集に進まない復旧専用導線を合成で確認する。旧アーカイブ・旧保存は削除・上書きしない。
- PROJECT・REQUIREMENTS・ARCHITECTURE・DATA_MODEL・FILE_STORAGEを製品変更と合わせて更新し、同期・認証・日時付き閲覧副本を本人専用Webだけに適用。従来ローカル利用のネットワークなし・旧ファイルの保全・固定条件は維持する。
- 作業初期に許可済みの合成環境でiPhoneの通常入口を確認しPWA／Safariの判定根拠と、オフラインが既定オフ・選択した端末だけ閲覧可能な証拠を残す。この機器・認証境界の合否と、本人専用操作のuser_trialを分ける。本人操作が必要なら到達画面まで用意して別記。ローカル再現は実機やCloudflareの合格の代わりにしない。独立実装レビュー：要（認可、移行、CASと履歴、復元、端末内副本の境界）。
