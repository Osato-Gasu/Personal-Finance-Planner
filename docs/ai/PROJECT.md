---
schema: 1
commands: {"install": "npm ci", "build": "npm run build", "test": "npm test", "lint": "npm run lint", "typecheck": "npm run typecheck", "format_check": "npm run format:check", "verify_launcher": "npm run verify:launcher", "portable": "npm run test:portable"}
merge_check: ["npm run typecheck", "npm run lint", "npm run format:check", "npm test", "npm run verify:launcher", "git diff --check"]
ci_recommend_paths: ["src/**", "tests/**", "index.html", "Personal-Finance-Planner.html", "package.json", "package-lock.json", "vite.config.ts", "tsconfig.json", "eslint.config.js", "tools/**", ".github/workflows/**"]
ci_skip_paths: ["docs/**", "README.md", "AGENTS.md", "CLAUDE.md", ".claude/**"]
ci_workflow: ".github/workflows/ci.yml"
risk_paths: ["src/domain/**", "src/rules/**", "src/data/**", "docs/product/**", "Personal-Finance-Planner.html", "package.json", "package-lock.json", ".github/**"]
strict_when: ["計算式・端数処理・制度ルール（適用期間と出典）を変える", "保存形式・移行・インポート／エクスポートを変える", "配布・公開（Pages等）を扱う"]
verify_capabilities: {"cloud": ["npm ci / typecheck / lint / format:check / test / test:rules / test:nisa / test:ideco / test:overview", "npm run verify:launcher（root launcherの鮮度）", "git diff --check"], "local": ["npm run test:portable（Edge/Chromeでfile://を実行。Windows）"], "user_only": ["ブラウザでの画面操作・見た目の確認", "JSONバックアップの保存と復元の実操作"]}
roles: {"brain": {"agent": "Claude Code Cloud", "model": "Sonnet", "effort": "medium（ユーザーが毎回選べる。これは既定）"}, "orchestrator": {"agent": "Codex Cloud", "model": "6.1 Sol", "effort": "medium"}, "implement": {"agent": "大きな実装・修正はMainが呼ぶサブ（別の実行）。小さな修正（目安: 1〜2ファイル・数十行以内で、手元の検査ですぐ確かめられるもの）だけMainが直接", "model": "6.0 Luna", "effort": "high（難しい部分は負荷を上げ、足りなければ6.1 Solのサブ）"}, "investigate": {"agent": "サブ（別の実行）（範囲が広く判断の幅が小さい調査だけ。着手前の調査は基本Main）", "model": "6.0 Luna", "effort": "medium"}, "verify": {"agent": "Codex Cloud（別の実行）", "model": "6.0 Luna", "effort": "xhigh"}, "review": {"agent": "Codex Cloud（別の実行）", "model": "6.1 Sol", "effort": "medium"}, "top": {"model": "6.0 Astra", "use_when": "Solの高負荷で検討しても残る、証拠のそろった難問の診断だけ。修正・検証・PASS判定には使わない", "effort": "medium（必要ならhigh）", "max_per_issue": "2"}, "claude_implements_when": ["UI/UX刷新のTASK", "Sharedの改修に付随する規則整合性の確認", "週制限枠が余ったとき"], "claude_models": {"sol_equivalent": "Sonnet 5.5", "luna_equivalent": "Haiku 5.5"}}
profiles: {"saving": {"roles": {}, "loop_on": ""}, "normal": {"roles": {}, "loop_on": ""}, "rich": {"roles": {}, "loop_on": ""}}
---
# PROJECT — 暮らしと資産プランナー

`Osato-Gasu/Personal-Finance-Planner` 固有の恒久条件の正本。front matter の `roles`・`profiles`・`verify_capabilities.cloud` は既存のShared経路用。新規開発の共通手順とProject固有条件の境界は下記に定める。このrepositoryは公開なので、個人情報・実データ・ローカルの絶対パスを書かない。

## 新規開発（ai-dev-workflow）

この節の Main 統合後、固定された適用経路がない新規開発には共通規定を直接適用する。共通規定の参照には固定版を置かない（本人決定 2026-12-08）。開始・再開・引継ぎの都度、GitHub `Osato-Gasu/ai-dev-workflow` のリモート `main` の現在のコミット SHA を確定し、その同じ SHA でルートの `AGENTS.md` と `RULES.md` を読む（[入口](../../AGENTS.md) の「共通規定の読取」と同じ手順）。読み取った SHA とファイル名は作業記録に残す。すでに適用版を記録した作業では最新の読取と適用版を区別し、記録済みの版・条件を新しい版の内容で上書きしない。委任／単独・役割・調査・修正枠・独立レビュー・終了報告（DEV-05）・予約の適用対象（DEV-06）は共通規定を正本とし、ここに複製しない。

このProjectの TASK 形式、必須の `merge_check`、`risk_paths` と `strict_when`、Windows の `file://` 実機条件、本人操作・試用の区分、公開禁止、CI の記録と実行条件、製品不変条件は維持する。新方式で旧 Shared の `task start`・完了補助・自動claimは使わない。担当・再開用セッションIDは認められた手配経路で管理し、公開記録に識別情報を載せない。経路や許可が未確認なら影響する操作だけ止め、別環境や別手順へ自動で切り替えない。

## ローカルCodexの新規開発

端末の作業ルート・開発生成物・専用資源の撤収は横断運用として共通 [DEV-01](https://github.com/Osato-Gasu/ai-dev-workflow/blob/main/RULES.md#dev-01) と [DEV-05](https://github.com/Osato-Gasu/ai-dev-workflow/blob/main/RULES.md#dev-05) の該当項目を参照する。固定されている適用版・担当・受入・承認・予約条件の変更は伴わない。

**履歴の見出し。** 以下および「版の確認と再開・引継ぎ」は、移行前に旧ローカルCodex経路を固定・着手・記録した TASK にだけ適用する。現在の新規作業には適用しない。

**当時の適用範囲。** TASK-023の移行後、この新しい共通規定への切替前に旧ローカルCodex経路で固定・着手・記録した作業に適用する。既存の別経路や合意済みflow・例外には遡及しない。

**参照版。** 共通規定の固定参照（旧版 `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f` の指定）は本人決定（2026-12-08）で廃止し、[新規開発（ai-dev-workflow）](#新規開発ai-dev-workflow) と同じ動的参照に従う。着手・再開・引継ぎの都度、`Osato-Gasu/ai-dev-workflow` のリモート `main` の現在のコミット SHA を確定し、その同じ SHA でルートの `AGENTS.md` と `RULES.md` を読み、複製しない。この切替の前に適用版を記録した作業では、その記録済みの版・条件を正本とし、この変更で遡って変えない。ローカルCodexにこの共通規定を直接適用せず、DEV-06の予約も対象外。Codexの役割・工程はこの節、個別の受入条件は対象TASKが正本。

### 担当と許可

- **委任（既定）。** ローカルCodexの進行役が範囲・受入条件・維持すべき動作・レビュー要否と理由・許可を整理し、別のローカルCodexを実装担当にする。実装担当だけが候補を実装・修正し、ローカル検証を行う。進行役は候補と証拠を照合し、指摘を同じ実装担当へ返し、結果を報告する。
- **単独。** 本人が実装方式として「単独」と明示したときだけ、同じ担当・同じセッションを原則として実装・修正・ローカル検証を続ける。例外は[版の確認と再開・引継ぎ](#版の確認と再開引継ぎ)の条件に限る。必須の独立レビューは省かない。
- **独立レビュー。** 着手前に要否・理由・範囲を記録する。TASKの必須条件、`strict_when`、高リスクの変更（`risk_paths` も照合）、または操作権限や適用経路の変更では、進行・実装に関わっていない読み取り専用の別担当に試験済み候補SHAと証拠を渡す。判定に影響する変更をしたら再検証と再レビューを行う。必須の確認が得られなければ未確認とし、完了にしない。
- **許可。** セッションの起動・再開と、実装・作業枝へのpush（claimを含む）・Main統合は別に確認する。TASKには各操作の可否・担当・対象を記録し、未確認の操作は行わない。「委任」「単独」、レビュー合格、ローカルコミットの許可は、push・PR・統合の許可を兼ねない。委任の実装・レビュー担当はpush・統合しない。進行役（単独時は窓口を兼ねる担当）だけが、別途許可された範囲で行う。

### 着手、実装、確認

1. 進行役は GitHub の最新Main（`git ls-remote origin refs/heads/main`）、現在の作業状態（`git status`・`git worktree list`）、TASK・担当・ローカルとリモートの枝・PRを照合する。ローカル作業の許可があり、`git fetch origin main` で取得したコミットが照合した基準SHAに一致し、クリーンな作業領域で重複がない場合にだけ、そのSHAから `git switch -c local/TASK-NNN <基準SHA>` でローカル作業枝を作る。ユーザーの差分やMainは動かさない。TASKは既存の形式を使い、経路・方式・参照版・基準SHA・担当・許可と、適用する再開・引継ぎ条件を記す。新規経路でSharedの `task start` を実行してclaimしない。
2. 委任では、実装担当を別セッションで起動でき、同じ担当を再開できるローカルの手配経路と本人の許可を、起動前に確認する。利用中のローカル環境の起動・再開機能を使い、実装担当にTASK・基準SHA・作業枝・許可範囲を渡す。正確なセッションIDは非公開の実行記録に残す。元セッションの再開時は同じローカル環境・チェックアウト・セッションIDを照合し、「最新」で選んだり使い捨てのセッションに置き換えたりしない。元セッションが再開できない場合は[版の確認と再開・引継ぎ](#版の確認と再開引継ぎ)に従う。単独・Cloud等に自動で切り替えず、手順に記載しただけの経路を実測済みとはしない。
3. 実装担当はローカルで候補を固定し、受入条件と影響範囲を既存のコマンドで確認する。Node.js 24・npmを使い、依存導入は `npm ci`。製品差分の検査はfront matterの `commands`・`merge_check` と製品不変条件を参照し、Windows実機が必須なら `verify_capabilities.local` も確認する。文書のみの候補は参照整合・適用境界・保護対象の差分を確認する。どの候補も `git diff --check <基準SHA> <候補SHA>` と作業領域の状態を確認し、候補SHA・検証結果・未確認事項を記録する。
4. 進行役は必須の独立レビューと試験を区別して確認し、未確認・既存FAIL・候補でのFAILを分けて返す。修正後は新候補と影響範囲の証拠を照合する。ローカル候補・push・Main統合の状態は別に報告し、許可がローカルコミットまでならそこで返す。旧経路の完了補助を新規経路の検証や統合に流用しない。

### 版の確認と再開・引継ぎ

- **最新版の確認。** 開始・再開・引継ぎ時と、正式な試験・レビュー・統合に入る区切りで、Projectと共通規定の最新版を確認する。既存TASKでも固定条件と矛盾しない運用は次の区切りから取り入れ、採否と理由を既存の作業記録に残す。適用版と参照した最新版が異なる場合は両方を記す。最新版を確認しただけで固定参照を差し替えず、仕様・合格条件・必須の試験やレビュー・経路・許可・候補履歴・消化済みの枠を変更しない。
- **再開。** TASK番号を起点に、TASKファイル、記録済みの作業枝・PR、既存の作業記録から、現在地・候補SHA・証拠・判定・残りの修正枠・担当と許可を照合する。元の会話を読めることは前提にしない。通常は元セッションを再開する。照合できない事項は未確認として、影響する操作を実行しない。
- **元セッションを再開できない場合。** この引継ぎ手順を着手時の適用経路に含む新規ローカルTASKに限り、単独・委任とも、固定のTASK・flow・Projectが同一セッションを必須としておらず、担当の役割・モデル条件と操作許可を維持できるときに引継げる。元担当の終了または以後の書込みを防げることを確認し、同時に書き込む担当は一人に限る。時間経過や元セッションが開けないことだけでは書込停止とみなさない。引継ぎ先・担当交代の根拠・作業枝と候補SHA・証拠と判定・残り枠・許可を既存の作業記録に残し、引継ぎ先が照合して受領したことを確認してから同じ候補系列を続ける。経路を変えず、修正枠は増やさない。
- **停止時。** 記録やエラーから原因を切り分け、固定条件と許可の範囲で対処するか、同じ完了条件を満たす許可済み手順を使う。対処を確認して止まった工程から再開し、条件が変わらないまま再試行しない。解決しない工程だけを未確認として、原因・試した対処・残る条件・次の手を既存の作業記録に残す。独立して可能な調査・準備・検証は続け、必須ゲート・承認は省かない。
- **進捗。** 通常の進捗・試験待ち・独立レビューの判定待ちは、本人の回答が不要ならTASK番号・現在地や待ち先・閉じ可否を短く平文で伝える。試験とレビューを区別し、未確認の実行を断定しない。待っているだけで確認待ち・完了扱いにしない。

## 既存TASKとSharedの経路

既存の固定TASKは、そのTASKの仕様・担当・検証条件・適用版・許可および着手時に固定した再開条件を保つ。ローカル経路を記録済みのTASKは同じ作業枝・方式・担当・参照版・許可を照合し、記録済みの手順で再開する。同一セッションを固定条件とする場合は維持し、新しい引継ぎ手順を遡及しない。既存枝を使い、新規の基準SHAで作り直したりShared経路に切り替えたりしない。

以下は既存のShared経路に限る。[SHARED_RULES.lock.yml](SHARED_RULES.lock.yml) が版を固定する。[複製されたRULES](shared/RULES.md) と [ROLES](shared/ROLES.md) を読み、必要な手順は [既存のskills](../../.claude/skills/) を参照する。ひな形は [Sharedのtemplates](shared/templates/) に残す。

- [TASK-021](tasks/TASK-021.md) はローカル実測の範囲で完了（2026-11-29、ユーザー指示によりローカルのClaudeセッションがcloud欄コマンドのローカル実測と文書整備を行いMainへ統合。Cloud環境固有の残確認は同日のユーザー決定で対象外。Shared claimは不使用）。[TASK-022](tasks/TASK-022.md) は後続として仕様・履歴・レビュー条件を維持する。いずれも恒久には新規ローカル経路へ移さない（TASK-021の上記はユーザー指示による一時的な実施で、恒久の移管ではない）。
- Shared経路での準備は [orchestrateの「作業の準備」](../../.claude/skills/orchestrate/SKILL.md#作業の準備task開始時ユーザーに確認せず最初に実行) を参照する。新規claimの `task start` は `work/TASK-NNN` をGitHubにpushするため、明示のpush許可がない場合は実行しない。claim済みなら、許可された既存の環境で担当・ブランチ・SHAを照合し、手順に従って `task start -Resume -ExpectSha <SHA>` で再開する。既存の環境や許可が揃わない場合は未確認とし、別経路で代替しない。

## 目的
- 個人利用の資金計画（給与・手取り・家計・NISA・iDeCo・将来資産）をブラウザ内で試算するローカルファーストWebアプリ。バックエンドなし。
- 要件・設計・計算・制度ルールデータの正本は `docs/product/**`（`REQUIREMENTS`・`ARCHITECTURE`・`DATA_MODEL`・`CALCULATIONS`・`RULE_GOVERNANCE`・`REVIEW_POLICY` など）。ここへ写さない。

## 技術構成
- Vite / TypeScript / Vanilla DOM / Vitest / ESLint / Prettier。Node.js 24（`.nvmrc`）。
- 配布物はrootの単一HTML `Personal-Finance-Planner.html`（`npm run build` が生成・同期。HTTP server・Node・外部通信なしで動く）。
- 位置づけ: `src/domain`（計算）・`src/rules`（制度ルール）・`src/data`（保存・インポート）・`src/modules`（画面）・`src/app`。

## 製品不変条件（どのTASKでも緩めない）
1. **Monetary calculation and rounding** — 金額計算と端数処理の意味を変えない。
2. **Effective rule periods and sources** — 制度ルールの適用期間と出典（source identity）を保つ。
3. **Double counting prevention** — 二重計上を防ぐ。連動値の正本は一つ。
4. **Data preservation** — データ保全: 移行・インポート・エクスポートは無損失。検証失敗や取消で既存データを変えない。ユーザー保有データを守る。
5. 古い値（stale）を表示しない。合計の整合を保つ。未対応の条件は黙らず明示する。
6. XSS等の基本的なセキュリティ。
7. 製品の要件・必須受入条件は `docs/product/REVIEW_POLICY.md` が正本で、その必須項目はそのまま有効。製品の意味・制度ルール・パッケージ版・保存形式の変更は、governanceの作業に混ぜない。変更時は該当の個別suite（`test:rules`・`test:nisa`・`test:ideco`・`test:overview`）と全体suiteを通す。

## 完了と公開
- 個人利用の製品。配布・Pages公開・releaseは通常の完了操作ではない。必要になったら、ユーザーの新しい依頼とTASKで行う（RELEASE.md が要る時に作る）。
- root launcher `Personal-Finance-Planner.html` はsrc変更と一致していること（`npm run verify:launcher`）。launcherを守る。
- 既存経路のローカル完了の補助: `tools/complete-task-local.ps1`（Windows、PowerShell 7／5.1互換）。

## 実機確認が必要な範囲（USER）
- ブラウザでの画面操作・見た目、JSONバックアップの保存と復元。`npm run test:portable` はWindows＋Edge/Chromeが要る（クラウドでは「未検証」）。

## Shared経路の返却メッセージの形
- **返却メッセージの形**: Shared ROLES「表示」に従う。コピペ用ブロックには受け手のAIが使う内容だけを書き、実行表・渡し先・ユーザー向けの一言はブロックの外に置く。このProjectでは、ブロックの根拠に確認した検証コマンドと結果を、残課題に未実施・未確認の事項を含める。

## Codex Cloud の注意
以下は既存Cloud経路で2026-10-11に観測した事実。現行環境への一般化やpushの許可を意味しない。TASK-021で予定したCloudの再実測（`verify:launcher` を含む）は未完了で、ローカルでの検査結果をCloudの結果にはしない。
1. Cloudの既定のローカルブランチ名は `work` で、`task start` 後に作る `work/TASK-NNN` と衝突する。先に `git branch -m work cloud-work-saved` で改名する（削除しない）。
2. `pwsh` はPATHに無い。ポータブルのPowerShell 7を、起動するプロセスのPATHにだけ足して使う。
3. 環境のホストはallowlistで制限されている。GitHubのfetchと `work/*` のpushは通る。
4. リポジトリの外への書込みは拒否される。出力はリポジトリ内とGitHubの作業ブランチに置く。
5. 2026-11-29: TASK-021をユーザー指示でWindowsローカル（Claudeセッション）が単独実施し、cloud欄のコマンド群と `shared.ps1 check` をローカルで実測した（結果表・警告一覧は `docs/ai/reports/TASK-021/CLOUD_SETUP.md`）。`verify:launcher` は `tools/sync-root-launcher.mjs --check` の読み取り専用バイト比較でブラウザ不要、ローカルではPASS・root HTML不変だった。ただし **Cloud側の実測（許可ホスト・pwsh導入・Node版・浅いcloneでのcheck・cloud欄の全コマンド）は依然未実施** で、上の「ローカルでの検査結果をCloudの結果にはしない」は有効のまま。Cloud環境固有の確認は、ユーザー決定（2026-11-29）によりTASK-021の対象外とした。実際にその環境を使う作業が生じた時点で、その環境上の新規の確認として CLOUD_SETUP.md を参照する。

## 決定（日付つき）
- 2026-12-08（本人決定 11:06 JST）: PROJECT.md の共通規定の固定参照版の指定（旧版 `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f`）をやめ、工程管理・FF14・7dtdwiki・7dtdmods と同じ動的参照へ変えた。着手・再開・引継ぎの都度、`Osato-Gasu/ai-dev-workflow` のリモート `main` の現在のコミット SHA を確定し、その同じ SHA でルートの `AGENTS.md` と `RULES.md` を読む。同日 11:05 JST の本人指示（固定参照版をその時点の現行版へ更新）は、この決定で動的参照への変更に置き換えた。この変更は今後の新規作業に適用する参照方式の変更で、開始済み TASK（TASK-062 を含む）の適用版・候補・確認作業は遡って変えず、製品コードには触れない。記録時に共通 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03` の `AGENTS.md`・`RULES.md` と Project Main `3d3092dee295436e0caa8bb39b414cf441fc1a1f` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md` を照合した。
- 2026-11-29: TASK-021を、ユーザー指示（「そのままローカルでMain統合まで」）によりローカルのClaudeセッションが単独で実施しMain統合まで行った。規定のCodex Cloudはその実行から確認できず、Cloud実測（許可ホスト・pwsh導入・Node版・cloud欄全コマンドのCloud側実測）は未実施のまま残す。Sharedのclaimは作らない（Cloudのclaim条件が未成立のため）。作業枝は `local/TASK-021`（基準 1597b529）。残工程（Cloud環境固有の確認）は、同日のユーザー決定により本TASKの対象外とし、Codex Cloudを次の担当として指定しない。TASKはローカル実測の範囲で完了（`status: DONE`）。実際にそのCloud環境を使う作業が生じた時点で、その環境上の新規の確認として行う。
- 2026-11-29: TASK-023で新規経路をローカルCodexへ分離。以下の従来の決定は既存経路・履歴として維持し、新規経路の担当・環境・許可には使わない。
- 2026-11-29: CIの起動条件を `workflow_dispatch` のみにし（`push`／`pull_request` を外した）、生成物の一覧 `docs/ai/TASKS.html` を、その生成器・試験・CI step・検査・adapter項目とともに削除した（TASK-022）。
- 2026-10-11: Shared 4.0 で再始動した（`AGENTS.md`・`CLAUDE.md`・この文書・`docs/ai/shared/`・`.claude/skills/`）。
- 2026-10-11 開発の経路と実行環境（ユーザー決定）: クラウドのClaudeセッション（頭脳）が窓口で、必要に応じてChatGPT（Pro）の設計レビューを使う（ユーザーが運ぶ）。Codex（Cloud）がオーケストレーター・実装・検証・独立レビューの4役を別の実行で担い（4役の分担は 2026-10-16 の決定で置換）、ユーザーが動作確認できる状態になるまで自律で進める。Claudeが実装を担当するのは、UI/UXの刷新TASKと、Sharedの改修に付随する規則整合性の確認に限る。ゲーム等の実機が要らないため、CodexはCloudを使う。ただしWindows／Edge／Chromeが要る確認（`verify:launcher`、`test:portable`）はCodex Cloudでは行えず、「ユーザー確認待ち」として残す。Codex Cloudの具体的な使い方（TASKの渡し方、ネットワーク、sandbox）は、最初のTASKで確認して、ここへ反映する。
- 2026-10-11 棚卸し（旧PROJECT.mdを振り分けた）:
  - 削除（Sharedに同じ内容）: 破棄・履歴書換え・強制削除をしない等の安全操作（RULES §2）、BLOCKED扱い、worktree掃除の条件の細則、TASK-xxxの正本の扱い。
  - 退役（Shared 2.xの語彙・仕組み）: `next_actor`・`GPT_ORCHESTRATOR`・authority・pointer／claim、`TASKS.html`生成、SharedSync自動登録（`DOWNSTREAMS`）、`PROJECT_ADAPTER.psd1` のShared2向け項目、REVIEW_POLICYの「同一TASK最大3回レビュー」と役割・routingの仕組み（Shared 4.0のモードとRULES §14が代わる。REVIEW_POLICYの必須条件は残る）。
  - 履歴へ: TASK-020、`CURRENT_STATE.md`・`BACKLOG.md`・`DECISIONS.md`・`PRODUCT_IDENTITIES.yml`・evidence・handoffs は変更せず履歴として残す。
  - 値へ移動: コマンド・CI・リスクパス・検証範囲・モデル割当は front matter。
  - 本文に残した: 製品不変条件、公開と配布の扱い、launcher。
  - Sharedへの昇格提案: なし。
- 2026-10-16 担当の分け方（ユーザー決定。Shared 76a85b4 の RULES §4の9・§5の14・ROLES に合わせる）: オーケストレーター（Main）が実装・修正を兼ね、量の多い定型作業や切り出せる調査だけをサブ（別の実行）へ分ける。検証と独立レビューは実装に関わらない別の実行が行い、Mainは代行しない。検証の負荷は内容で選ぶ（リスクhigh以上は最低high）。同じ問題で5回失敗したら（その間は負荷・モデルを強めてよい）頭脳へ返す。最上位モデル（`roles.top`）は証拠のそろった難問の診断だけに使い、同じ問題に2回まで。これは 2026-10-11 の「4役を別の実行で」を置き換える。
- 2026-10-17 担当とモデル・負荷の更新（ユーザー決定。Shared 6137fac の ROLES に合わせる）: 大きな実装・修正は、オーケストレーター（Main）が呼ぶ Luna のサブ（high）に任せ、Main（Sol・medium）は着手前の調査・採否・統合の判断と、小さな修正（目安: 1〜2ファイル・数十行以内で、手元の検査ですぐ確かめられるもの）だけを行う。直行は小さなTASKだけ。検証は Luna・xhigh、リスクhigh以上は Sol・high。独立レビューは Sol・medium。調査のサブ（範囲が広く判断の幅が小さいときだけ）は Luna・medium。頭脳は Sonnet・medium が既定（ユーザーが毎回選べる）。これは 2026-10-16 の「Mainが実装・修正を兼ねる」を更新する。
- 2026-10-17 訂正（ユーザー決定。Shared 1fc78ba の ROLES・RULES に合わせる）: 検証はリスクが高くても Luna・xhigh のままにする（`roles.verify` の `high_risk_*` を削除）。厳格モードでは Sol・medium の独立レビューが上位モデルの別の目になる。検証を強めるのは、INCONCLUSIVE が続く、同じ問題で詰まるときだけ。直行は変更目的全体の累積規模が小さな修正の目安に収まる TASK だけ。TASK の risk が high 以上なら標準以上、critical なら厳格。完了時の実行表は廃止した。上の「リスクhigh以上は Sol・high」は取り消す。
- 2026-10-17 Claudeで回すときの規則（ユーザー決定。Shared 3fd6da1 に合わせる）: Claudeが実装する場面（UI/UX刷新、Sharedの改修に付随する規則整合性の確認、週制限枠が余ったとき）では、頭脳を担当しているセッションがそのままオーケストレーター（窓口を兼ねる）になり、実装まで行う。規則はCodexと同じで、モデルは Sol 相当=Sonnet 5.5、Luna 相当=Haiku 5.5。検証と独立レビューは実装に関わらない別の実行。診断モデルは 6.0 Astra と版を明記した。

## 本人専用Webの同期（TASK-110）

本人専用HTTPS版だけに、同一オリジンのWorkers・Access・D1を使用する。npm run build:sync の dist/sync を独立配備する。従来のローカル経路と通常Webの制限は維持する。合成環境は専用の新しいホスト・Accessアプリ・D1を使う。既存対象を変更しない。Accessで本人のメールだけを許可し、全パスで保護を先に確認する。公開経路・previewは無効。隔離した非公開設定に専用ルートとDBバインドを指定し、ORIGIN、ISSUER、AUDIENCE、OWNER_EMAILは環境ごとに許可された秘密注入経路で設定する。worker/schema.sql は空の専用DBにだけ適用する。機械門前の配備、試験での本番接続、実家計投入は禁止。
