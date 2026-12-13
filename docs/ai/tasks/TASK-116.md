---
schema: 1
id: TASK-116
title: "本人専用同期の切替試験を是正し、合成環境で同期を確認する"
kind: fix
status: DONE
mode: strict
risk: critical
owner:
branch: work/TASK-116
touches_paths: ["docs/ai/PRODUCT_IDENTITIES.yml","worker/**","src/**","public/**","tests/**","tools/**","wrangler.*","package.json","package-lock.json","Personal-Finance-Planner.html","docs/product/**","docs/ai/PROJECT.md","docs/ai/tasks/TASK-116.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：iPhone実機、通常入口・バッジ確認と本人試用を後確認"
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

## 統合結果

- 候補2/7、支援0/5。自力修正 fced476dd16422280e0602e20874ba2c504ce97c で対象22件・全体979件を含む25検査、隔離Windows VM、独立再レビュー（指定の読み取り専用・ephemeral、GPT-6.3 Astra／Medium）と[必須CI 49111736019](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49111736019) が各終了0。必須0、任意1（代替消去に成功しても失敗と表示し得る）。共通規定の再読取版も上記と同一。
- 専用Remote D1の空確認、合成投入、履歴30世代・訂正・容量境界を確認。超過の負例のみ期待どおり終了1、前後の照合は終了0。実データ投入・移行なし。
- [Cloudflare公式の単一Worker保護](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)を採用。合成専用Workerを経路なしで配備し、専用InPrivateで本人メール完全一致の新規許可ポリシーをこのWorkerだけに適用。全URLでログイン必須を確認後、リポジトリ外の配備設定だけで workers_dev を有効化。preview_urls は無効のまま。配備・設定・経路変更は終了0。独自ドメイン購入・既設Access変更なし。
- 未認証の /、/index.html、/api/state、/api/save は4件とも同じAccess認証先に302。本人認証済みEdgeで合成版36を読み、表示名を保存して37、36を復元して38。D1で37の変更、38と36の内容一致、履歴30件（最古8）、月次2版を確認、終了0。
- [製品PR #175](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/175) を a42101f460096b87909e6afbe8f291045c4cdd62 でMain統合。候補と統合版のtreeは 7166baa0629a1181644c6afe37377061f2ac2789 で一致。統合後も対象22件、全体979件、旧HTML鮮度、差分、D1再照合が各終了0。Edge再読込で確定版38、未認証4経路のAccess転送を再確認。本票だけの完了記録で製品判定を再利用。iPhone実機・通常入口・バッジと本人試用は user_trial: PENDING。本番切替は対象外。

候補SHA別 evidence の SHA-256

- results.txt 2714D857C8CD6444DB18B9D60E8CEE3FEA837519D26DC12F53621BFA7AAF21D8
- review.txt 1814583A8DDED95FDAF3EEB7F566F3DF4758E289BF0EEEE642238120A594A1BA
- vm.log AC7A7A1F87A15D90CF3AE6B3DD8DE7437BAC317B276C2DDDD1532439749C1845
- ci.log F075C75B29A6D72AA7872F46E9A9F6E3349C0A5A0C0B13FAC92681F26E0EC30C
- cloud-result.log F1EDF6CBD71FAA8757D29CD4AA5063B47E274C62635C60F923B0DFC275840D89
- private-deploy.log D098686982FB7B81B81F97B42B72AC073066A13CA4A4217AD5B70E90251F696D
- access-live.log 7BBE9BD004138FC213F5A8FF2C3736A75FA9BBA0368CD19EABF42D916346C87E
- post-results.log 3DC2E2D1EFB05AD159E9ABE2BB0D0BB9BC842FC107EE944BC62B73AAD21FED8D
