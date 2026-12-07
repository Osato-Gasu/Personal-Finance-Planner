---
schema: 1
id: TASK-059
title: "資産管理｜ポータブルCIの隔離プロファイル照合を安定させる"
kind: chore
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-059
touches_paths: ["tools/test-portable-build.mjs", "tools/portable-profile-proof.mjs", "tools/portable-profile-proof.test.mjs", "docs/ai/tasks/TASK-059.md"]
verification: PASS
runtime: PASS
ci: PASS
next_action: "完了。統合済み・候補とMainの試験器差分なし"
shared:
---

# TASK-059｜ポータブルCIの隔離プロファイル照合を安定させる

確定設計 R1。対象は単一HTML版の Windows Edge ポータブル試験の試験器。製品の保存、ブラウザー分離要件、TASK-056／057の仕様・状態・既存試験の合否は変更しない。[本人依頼](https://app.slack.com/archives/C0CMHLCHN8M/p1796634270927469)。最新読取は Project Main `cd25546b86647c6f6f5c5e247baafb57fd25a520` の AGENTS.md、PROJECT、BACKLOG、TASK-058、共通 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03` の AGENTS.md／RULES.md。GitHub MainのTASK記録・リモート枝・Issues/PRを確認し、同Projectで見える範囲にTASK-059はなく、本設計枝に登録する。運航のローカル予約は着手前に照合し、重複なら作業開始前に正本を合わせる。

## 原票で分かったこと

- PR #63 は GitHub 上で統合済み（統合コミット `cd25546b86647c6f6f5c5e247baafb57fd25a520`）。初回 [47778345531](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/47778345531) は `b371b0d13d402698d53448ccb801eeb4324d5e2d` の Windows Edge・`r5-true-overlap-1` で、期待が使い捨て領域の `…/r5-true-overlap-1/Default`、比較出力が checkout ルート。後続の [47783729520](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/47783729520) は同じheadで成功し、ログに TASK-057競合10試行とポータブル全体の合格がある。このため恒常的な再現ではなく、同一SHAでの間欠失敗として扱う。
- PR基点 `789c7b424c9340ede573de417056dc86b46a04c9` とPR headの試験スクリプト全体は同一ではないが、`launchSystemChromium` の `chrome://version/` にある `#profile_path` の値を `path.resolve(...).toLowerCase()` し、専用 `directory/Default` と等値比較するブロックと、該当競合ケースの起動部分は同一。統合Mainの試験器のblobはPR headと同一。試験で検出した値が作業フォルダーだったことは、実ブラウザーが作業フォルダーをプロファイルに採用した証明ではない。空の文字列が `path.resolve` で作業フォルダーになる可能性（[Node.js 24のpath仕様](https://nodejs.org/docs/latest-v24.x/api/path.html#pathresolvepaths)）、表示の確定前、CDPの接続先違い、引数・実ディレクトリの問題、短縮名等の表記違いを区別する。
- 旧Mainの [47780380338](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/47780380338) はガバナンスの `current TASK runtime is invalid: docs/ai/tasks/TASK-056.md` で停止し、ポータブルの工程は未実行。**別扱いとし、このTASKに同梱しない。** 最新取得時のMainの056記録は既存validatorの許容値 `PENDING` だったが、同じ最新Main SHAでのガバナンス合格はここでは確認していない。必要なら運航が既存文書の担当へ別件として戻し、事実に合う値と証拠を照合する。TASK-059の実装差分でTASK-056の記録やvalidatorを書き換えたり、ガバナンスをスキップしたりしない。

## 変更範囲と合格条件

1. **原因の切り分けを先に行う。** 候補と対照の実行SHA、Windows／Edge／Node／Playwright版、実行場所を固定。専用プロファイルの割当ID、起動引数・ブラウザー実プロセスと当該プロファイルのDevTools接続の対応、表示の取得生値（空や空白を判別できる）、期待パス、生値の絶対性、実在と解決後の同一性、観測時点・作業先を、試行IDでひも付ける。通常利用のプロファイルに接続せず、CIやローカルの場所は原票で合成ID化してよい。CIと許可済みWindowsローカルを比較し、違いが「パスそのもの」「採取タイミング」「表記」等のどれかを記録する。同じ症状の再現か、元の失敗原票と対応する再現・正負の対照で切り分ける。原因を裏付けられなければ修正を推測で採用・完了とせず未確認を返す。
2. **分離の確認を弱めない。** 期待値は試験が割り当てたその回の `Default` の実体。観測値は、当該起動の隔離ブラウザーを照合した上で得た非空・絶対・存在するパスの実体。両者が同一、かつ試験専用の許可済み領域と当該試行に属するときだけ通す。空・相対の観測値をcwdに補完しない。短縮名・大小・区切りなどの差は同一実体と確認できるときだけ受理し、文字列の部分一致や広い親フォルダー一致、前回の記録では合格にしない。観測準備待ちが原因なら、同じ接続内で必要な観測が揃うまで上限を明記して待つことは可。ただし確定した不一致、別接続、権限・帰属不明の上書きや再起動によるPASS化は不可。既存の起動・試験・製品側の期限は伸ばさない。許可済み合成領域以外への書込み、既定プロファイルへの切替、ブラウザーのフォールバックや固定テストの無効化で回避しない。
3. **正負の対照。** 同じ専用プロファイルの通常表記と、Windowsで同じ実体と実証できる別表記は合格。空・空白・相対・取得エラー／期限切れ・存在しない場所、checkoutルート、別試行の実在プロファイル、別ブラウザーや別のDevTools接続は拒否する。リンクやジャンクション経由で専用領域外に解決される例も拒否し、すべて使い捨て合成物で実演する。負例の失敗は試験全体に伝播し、対象の競合操作を開始しない。接続先の帰属を確認するまで、オフライン設定・終了指示など他のブラウザーに影響し得る操作を行わない。誤接続の負例は別の使い捨てブラウザーで行い、帰属を確認できた自分の試験プロセスだけを撤収する。正例／負例の証拠はテスト対象だけを示し、ユーザー名や個人のローカル環境・既定プロファイルを公開しない。
4. **正式確認。** `r5-true-overlap-1` を飛ばさず、TASK-057の既存競合行列・単一HTMLポータブル全体を標準 Windows Edge の隔離環境で完走。候補SHAを固定し、Windows CIの所定のワークフローでは同じSHAで2回連続成功、指定Windowsローカルの隔離環境でも全体を1回合格。間欠性に対しこの回数と正負対照を組み合わせる。全実行を記録し、失敗の消去・除外・単なる再実行だけを是正としない。ガバナンスの独立した不良で所定のCIに到達できなければ、許可済み診断の結果は別に残し、正式CIは未確認のままとする。CIの緑表示だけでなく該当ステップ・件数・証拠・候補SHAを確認する。
5. **差分境界。** 試験器・専用の補助とテスト、当該TASK記録に限る。上の補助ファイルは必要な場合のみ。製品ソース、生成済みHTML、保存スキーマ、ワークフロー設定、ガバナンス、TASK-056／057の記録・合否は不変。ビルドとroot launcher鮮度、既存回帰、差分検査をProject規定に従い確認し、隔離境界が変わらないことを示す。範囲を越える必要が判明したら、その変更だけ設計に戻す。

## 引き渡し

対象は Personal-Finance-Planner のTASK-059。実施は Windows CI＋許可済み Windows 開発・検証端末（標準Edge、`file://`、隔離合成プロファイル。実名は実施前に運航側が指定）。独立実装レビューは **要**。実プロファイル誤利用によるデータ影響を防ぐ試験基盤境界の変更のため、別の読み取り専用 Astra／Medium が、試験済みSHA、同一性／別領域の拒否、原票、製品や固定契約を変えていない差分を確認する。本人の明示GOの確認・実行手配・進捗は運航側。設計記録は実装・CI発火・push・統合の許可ではない。

## 設計レビュー

Astra／Medium が固定 `ac0675d69a0014b8bf8ed0be9b1bca8b236d0377` を読み取り専用で独立レビューし合格（必須0件・任意1件）。任意を採用し、同一性の確認前にオフライン設定・終了指示を出さないことを、既存の隔離条件の確認事項として具体化した。READY は設計登録であって、実装開始や正式CIの許可・合格ではない。

## 実施記録

- 基準は Project Main `e1fb8f017391657b111761d7e6cf8b663a788d88` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md`。固定記録は `c0ce745b99e8ef46417795662cf50f39ac0c173f` のこのファイルのみを取得し、既存TASKの記録を持ち込まない。共通の適用版と最新読取版はいずれも `79e2878ca74b3a555bcfcf2167eba7cee79b6b03` の `AGENTS.md`・`RULES.md`。
- 担当セッション方式。運航から実施GOと専用ノートPC（実名は非公開の運航記録に記録）の指定を受領。標準Edge、単一HTML、使い捨て合成プロファイルに限定し、別端末は使わない。独立実装レビューは読み取り専用の別担当（Astra／Medium）。判定対象は試験済みSHAと隔離境界、正負対照、原票、製品・固定条件の差分。Main統合は対象外。

### 原因の切り分け

- 初回 Windows CI（run 47778345531）は変換後が checkout ルートで、取得生値・接続PIDは保存されていなかった。同じ SHA の run 47783729520 は完走。旧 Main の runtime エラーは切り離す。
- 基準 SHA のノートPC対照（Node 24.20.0、Edge 158.0.4370.45、同じ専用 WebSocket と起動 PID を照合済み）では、通常の load 待ち24回は表示済み。早期採取の12回中1回で生値が空、旧変換は checkout ルート（採取78 ms）、同じ接続の次の非空値は専用 Default の実体と一致（114 ms）。比較出力を再現し、採取タイミングだけで起きることを実測した。初回 CI 自体の生値と接続は未確認のまま。原票は非公開の専用証拠領域に保全（SHA-256: ea5cd8a65a76800b9e5cdbbf8a756ea54f800eb57006475b865b9beb0906bc0b）。
- Chromium の表示側もパス情報を非同期で返す（https://chromium.googlesource.com/chromium/src.git/+/e5a1aedac20368a19da960967ed7464a57b2210c%5E%21/）。試験器では非空表示まで同一接続で最大3秒（従来のページ遷移期限内）だけ待ち、非空の不一致・取得エラー・期限切れを再試行しない。候補の CI・ローカル原票では採取段階と接続帰属、期待実体の一致を比較する。

### 候補の履歴

- `b599bf841c2fcb9e456649c9879d05d56e3ed5f3`｜主担当｜ポータブル全体と競合10試行は合格。通常の自動試験で対照モジュールにテスト定義がないため不合格。正式判定には使わない。
- `5cdd9c88d17adb97adc080f614e65176f64e3f5e`｜主担当｜通常の自動試験691件、型・lint・整形・launcher鮮度・ガバナンスに合格。独立レビューで、対照が既存の明示Chrome指定でもEdgeを起動する回帰を指摘。対照を本試験で選択したチャネルに揃え、接続証明を既存の接続期限に収めた後継を再検証する。

### PR #65 の Windows CI 失敗と後継

- `6a4dd7bc3222a4836c289fb37aed9580cdf43131`｜主担当｜指定ノートPCの全体と正負対照16件・独立再レビューは合格。Windows CI [47790437604](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/47790437604)／[47790442808](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/47790442808) は不合格。いずれも対照16件合格後、接続前の `DevToolsActivePort` 読み取りで `EBUSY`。失敗位置はそれぞれ `r5-false-B-first` と `r5-true-overlap-1` の初回起動（起動後332 ms、218 ms）。前試行が同じディレクトリを再利用したケースではなく、ログから実際のロック所有者は確定できない。
- 同じ指定ノートPCの使い捨てファイルを別プロセスで排他保持すると、Node 24.20.0 の読み取りは `EBUSY` を返し、解放後に成功した。後継と同じ読取処理でも、保持中の `EBUSY` 1件を観測し、同じファイルの解放後に接続先情報を取得した（この対照はブラウザーに接続しない）。
- 後継は同じ起動・同じファイルを既存の上限20秒・200読取以内で待つ。`ENOENT`（未作成）と `EBUSY`（共有競合）のみ待機対象とし、永続ロック・その他の読取エラー・起動終了・期限切れは失敗のまま。起動ごとに待機理由と再起動の有無を記録し、接続先PIDとプロファイルの実体照合は変更しない。運航の明示依頼に従い、指定ノートPC・独立再レビュー・新しい同一SHAのCI 2回を確認する。PR #65を継続し、main 統合は行わない。

### 完了・Main統合（2026-12-07 JST）

- 最終候補 `f25ff92b3543b6677e66eb2865e5c827d02e57da`｜主担当｜指定WindowsノートPCの標準Edgeで `npm run test:portable` が1回完走。正負対照16件、`r5-true-overlap-1` を含む競合10試行、ポータブル全体が合格。通常の自動試験696件、型・lint・整形・launcher鮮度・ガバナンス・差分検査も合格。独立実装再レビュー（Astra／Medium）は必須・任意とも0件。
- 同じ候補 SHA の Windows CI [47793393953](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/47793393953) と [47793399321](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/47793399321) は2回連続合格。両方の「Test standalone file build」で正負対照16件、競合10試行、対象試行のプロファイル実体一致とポータブル全体の完走を原票で確認した。旧候補の2回の失敗記録は維持。
- 本人の統合GO（19:08 JST、運航経由）を受け、枝先を最終候補 SHA に拘束して [PR #65](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/65) を main へ統合した。試験器の統合コミットは `21915f35cb035046d31201b79871a94e39705482`。リモートから統合後の main を取得し、最終候補と同一ツリーであることを確認した。この完了記録は試験器・製品・生成HTML・CI設定を変更しない。
- 統合前に Project Main `e1fb8f017391657b111761d7e6cf8b663a788d88` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md` と、共通規定の適用版・最新読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03` の `AGENTS.md`・`RULES.md` を再照合した。
