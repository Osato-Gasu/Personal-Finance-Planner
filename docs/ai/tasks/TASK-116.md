---
schema: 1
id: TASK-116
title: "本人専用同期の切替試験を是正し、合成環境で同期を確認する"
kind: fix
status: ACTIVE
mode: strict
risk: critical
owner:
branch: work/TASK-116
touches_paths: ["docs/ai/PRODUCT_IDENTITIES.yml","worker/**","src/**","public/**","tests/**","tools/**","wrangler.*","package.json","package-lock.json","Personal-Finance-Planner.html","docs/product/**","docs/ai/PROJECT.md","docs/ai/tasks/TASK-116.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "隔離Windows VMで合成ページの文字コード・見出しと失敗条件を確定する"
shared:
---

# TASK-116｜本人専用同期の切替試験と合成環境の確認

- 独立実装レビュー要。試験結果の信頼性、認可・移行・CAS・履歴復元・端末副本を含む製品差分と証拠を、試験済みの同一SHAで別の読み取り専用 GPT-6.3 Astra／Medium が確認する。
- 運航の継続指示により[上限停止のTASK-110](TASK-110.md)の未統合候補 52078510ab86053ee14a0d072137e9c389187743 を実装資産として引き継ぐ。前票は不合格のまま。旧判定を合格の代用にしない。Main 255d777c1524094a4e51c0ed4a02a71cc4148b4e の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。最大番号115、111は既存のREADYで変更しない。共通直接適用、適用・読取版 695ca726d07518c27cb5a9759599df3df69d489a の AGENTS.md・RULES.md。
- 固定条件は[共通設計](../design/savings-and-web-20261213.md)と前票の受入・保存保全・本人限定条件。担当セッション方式（GPT-6.3 Astra／Medium）。本票は初回1、自力修正1、DEV-03の順の支援5枠、総候補上限7。再度上限に達して未合格なら停止報告する。前票の枠は復活させない。ノートPCの登録領域・Git管理先・専用作業先・一時領域・証拠先・空きと隔離Windows VMの接続を照合した。
- 当担当に記録PRの作成・統合、後継の実装、作業枝push、指定レビュー起動、機械門合格後の製品Main統合、統合後確認とDONE記録の統合を許可。実データ投入・移行、既存Access変更、実切替、一般公開は行わない。iPhone実機・通常入口選定・通常バッジ・本人試用は user_trial: PENDING。
- 着手解釈：隔離VMで旧試験の失敗を再現し、合成応答と実際の見出しを対照。原因に限定して試験を修正し、期待文字列・時間・切替後の遷移・旧保存とアーカイブ不変の判定は維持する。製品仕様の変更が必要なら根拠を示す。旧HTML・計算・旧保存、切断復帰と認証拒否、再送禁止を守る。
- 対象・全体・個別試験とPROJECT必須検査、旧HTML鮮度、Windows VMのEdge、独立レビュー必須0、同じ候補の必須CI合格を確認。その後に合成専用の新規Cloudflare対象だけで本人限定Access・Worker・D1の実環境を確認。接続先・権限の分離が不明なら操作しない。秘密値は記録しない。全門合格後にMainへ統合し、対象の再確認とDONE記録の統合を行う。

## 初回実装

- [記録PR #174](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/174) 統合後の Main 1d4ee3984eda7ec93209df7d9093bac6da32f81f が基準。前票の停止記録を保持し、未統合の実装を引き継いだ。
- 隔離Windows VMの接続が復旧し、ホスト確認終了0。CIと同版のEdge 158.0.4370.61で同一の合成HTMLを配信。文字コード未指定時はwindows-1252で見出し一致0、UTF-8明示時は文字コード点 U+5408 U+6210 を含む期待値と一致1。対照試験終了0、encoding.log SHA-256 3B74E1573FBCC7F1331DC103C26D6BC74EC9AE35D77424D67145F63F11B95BB5。
- 試験の合成HTML応答にだけ charset=utf-8 を明示。引継ぎ元からのコード変更はこの1行のみ。製品仕様・待機時間・判定基準は不変。初回候補、失敗時は自力1、支援5を上限とする。
- 初回 b5429e90977f59afe106a304fd97db515397093f は全体979件、対象22件を含む24検査とローカルD1が終了0。独立レビューは文字コード修正を妥当と判定。別に必須1件、任意1件（代替消去時の表示）があり未push。認証拒否の画面応答をそのまま返すとアプリが起動せず副本が残る。Service Workerの合成再現で401・403・認証転送の3件失敗（navigation-red.log、終了1）。
- 自力修正1回を使用。固定設計の「認証拒否の観測時は副本を除去」に適合させるため、同期専用の画面遷移で拒否を検出し、端末に空の失効印を残して開いたタブに通知。401・403では静的シェルで消去し、認証転送は妨げず次の起動でも副本読出し前に失効を反映する。拒否応答そのものは保存しない。仕様変更なし。切断再起動の対照を追加。残り支援5枠。ローカルWindows VMの再起動後に転送時の接続終了を確認。完全なブラウザー試験は同一候補のWindows指定CIで判定する。
