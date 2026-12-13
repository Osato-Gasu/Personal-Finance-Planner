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
