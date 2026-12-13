---
schema: 1
id: TASK-110
title: "Workers・D1・Accessの本人専用同期を接続する"
kind: feature
status: ACTIVE
mode: strict
risk: critical
owner:
branch: work/TASK-110
touches_paths: ["docs/ai/PRODUCT_IDENTITIES.yml","worker/**","src/**","public/**","tests/**","tools/**","wrangler.*","package.json","package-lock.json","Personal-Finance-Planner.html","docs/product/**","docs/ai/PROJECT.md","docs/ai/tasks/TASK-110.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "合成環境で同期、認証、移行、端末副本を検証"
shared:
---

# TASK-110｜Workers・D1・Accessの本人専用同期を接続する

- 固定設計・許可・運用・端末と試験枠：[共通設計](../design/savings-and-web-20261213.md)。設計基点 `224dc6f27ee73492a2b8e093eee416fa81d2c8f0`、共通読取・適用版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60`。依存：[TASK-109](TASK-109.md) の統合成果。本記録は実装着手・発注ではない。
- 同一オリジン、本人限定Access＋Worker側JWT、D1全体JSON＋revision・直近30世代・復元を共通仕様どおり実装。本番の一般公開はしない。資源・シークレット・iPhone試験と切替は共通の明示許可に従う。試験で平文の実家計を利用せず、候補と隔離環境を識別して証拠化。
- 合成のPC⇄iPhoneで双方向の保存と再読込、同一revision競合は一方だけ確定／他方409・本体と履歴無変更、切断再読込、履歴30件・復元でrevision前進、サイズ超過時は元のまま、本人以外／無効な認証ではデータを返さないことを確認。初回選択→照合→明示の一度の取込で既存データ・月末履歴を保持。通常JSON／完全アーカイブの差・再取込拒否・旧元データの保全を対照。実切替を行わず、運航が一方向の切替を行ったあとの通常入口がWebを指し、旧バッジ側から通常編集に進まない復旧専用導線を合成で確認する。旧アーカイブ・旧保存は削除・上書きしない。
- PROJECT・REQUIREMENTS・ARCHITECTURE・DATA_MODEL・FILE_STORAGEを製品変更と合わせて更新し、同期・認証・日時付き閲覧副本を本人専用Webだけに適用。従来ローカル利用のネットワークなし・旧ファイルの保全・固定条件は維持する。
- 作業初期に許可済みの合成環境でiPhoneの通常入口を確認しPWA／Safariの判定根拠と、オフラインが既定オフ・選択した端末だけ閲覧可能な証拠を残す。この機器・認証境界の合否と、本人専用操作のuser_trialを分ける。本人操作が必要なら到達画面まで用意して別記。ローカル再現は実機やCloudflareの合格の代わりにしない。独立実装レビュー：要（認可、移行、CASと履歴、復元、端末内副本の境界）。

## 着手記録（2026-12-13）

- 独立実装レビュー要。認可・移行・CASと履歴・復元・副本を試験済みSHAで別の読み取り専用 GPT-6.3 Astra／Medium が確認する。担当セッション方式、当担当が初回実装・自動試験・必要時の自力修正1回、以後はDEV-03。適用版は上記、最新読取は 695ca726d07518c27cb5a9759599df3df69d489a の AGENTS.md／RULES.md（同内容）。Main 255d777c、108・109 DONE、競合枝・PRなし。
- 継続依頼により当担当に実装、作業枝push、指定レビュー起動、必須指摘0・機械門とCI合格後のMain統合・DONE記録を許可。ノートPC登録領域内のGit管理先、専用checkout・tmp・evidenceと空きを照合。合成専用の新規対象だけを機械門後に扱い、既存Access・実データ・本番は変更しない。
- 変更は本人用Webの確定保存と同期、初回照合、復元、端末閲覧。上記条件を合成データの自己試験、既存全体検査、Windows VMと独立レビューで確認。旧保存・計算・単一HTMLの通信なしを維持。管理CLI疎通は終了0、既設合成先の指定なし。実機接続0台のためiPhone入口選定と実機確認は継続指示により通常バッジ・本人試用と同じ user_trial に分離し、合格扱いにしない。

- 初回 35d11a2ea00054ea59e69e3c224bbc7b9373f893（当担当）は全体978件・対象21件・必須ローカル検査終了0。独立レビューで別タブの失効後の有効化、遅延取得による副本の巻戻し、切替後の合成導線試験不足の必須3件。自力修正1回を使用し、端末内の排他・失効通知・再取得と版照合、旧保存保全を含む遷移試験を追加。以後は支援残り5枠。ローカルWindows VMは空き10GiB未満のため候補指定CIのWindows VMでブラウザー試験を実施する。
- 自力修正 7df3d44c8261c42a9d60db5c41fcf071397c7dcf は対象21・全体978件とローカル検査が終了0、独立再レビュー必須0件。候補指定CI [49102341426](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49102341426) は旧HTMLの6画面・外部通信0を確認後、同期版の切断再読込で「閲覧のみ」を表示できず終了1（ci-failed.log SHA-256 B49C74F0A23DD478D10FE66493F7DD19D5648014C9872A490DE00A1B58AFE258）。静的シェル復帰でオンライン表示が残る合成条件で同じ失敗を再現。Main統合・配備なし。
- 継続指示でDEV-03支援第1枠（GPT-6.3 Astra／Medium、隔離差分）を使用。当担当が同期版とブラウザー試験のみ取り込み。キャッシュ起動で同一オリジンの静的応答を照合し、判定中・HTTP失敗時の表示を禁止。復帰通知欠落時も再確認し、拒否時の消去、閲覧状態の維持、再送なしを対照。支援残り4枠。共通再読取は上記と同一。合成検証のみで実移行なし、iPhoneは user_trial: PENDING。
- 支援第1枠 278e34cfb6b8942f05ed199a57e2ad5415eb91b6 は対象21・全体978件、切断再読込の単体再現を含む18検査が終了0。独立再レビュー必須1件。静的応答復帰後も端末のオンライン判定が偽のとき認証APIを呼ばず副本を再表示することを、即時・遅延の2条件で再現（inverse.log、inverse-delay.log、各終了1）。未push。
- 支援第2枠（Claude Opus 5.5／Medium、隔離差分）を当担当が取り込み。判定不一致中は静的疎通を再確認し、応答があれば認証を照合する。許可時と拒否時のAPI到達、消去、重複イベント・再送なしをWindows VM向けに追加。支援残り3枠。共通読取版は上記と同じ。
