# REQ-20261231-0044-PFP-01 実コード・入力正本・一次監査証跡
Main 1f04bc588af21e53fb7ed0ff3860d98c314c5109（tree 436151aabda2aabc781896ff82eee8179f915d9c）。共通 ai-dev-workflow a95f6d44aceed52af127d53c4ecb3cdd4f691559。正本A Processed 1bMaXLPeYUVB0fH_36E1HQpxvYPT9qlr7o4_yYas8w8o、言い換えB 1JDRx38Wj5knvASqQV94ERfLnz2rnPr9Ttjtq_ThX93s をDrive get_document_textで取得。同一request_id/版情報一致。構造・詳細列のB追加とAのサイドバー項目を設計へ反映。正本モック 13mPKfXIuBdohBbe_WyO8pgQHig-xgI5D を読み、取得テキストのUTF-8バイト列 =103497、MD5=172847172030947269e770618f92befd、照合一致（MD5関数既知abc対照も一致）。
## 原文のDelta確認（実体）
A: 1単位、2ラベル、3sticky/黄色、4ステッパー/空欄補完、5重複/住民税/雇用確認/DOB、6家計簿余り。B: 1flex frame,2固定幅とgap,3上下padding/下border/z-index,4空欄無効化又は撤去,5重複/住民税/DOB,6詳細2列/390 1列。Bは固定padding-right調整だけを禁止、Aは補完額起点の増減を許容し、Bは空欄無効化/撤去寄り。両版の全項目を保持、操作や保存意味の変更は裁定へ隔離。
## 固定Main source blobs
AGENTS.md ace79ca9cb75983830773abff8a36ad534304855, docs/ai/PROJECT.md e193b21e2afd9a1bba6368d07925fd9ae26d293d, TASK214 8f69977bbc91c77d9c3988cffc8cbdb6c5d076e9, TASK215 5811ce53a270ce4303d3c17ea2e9558be334d8cf, TASK216 10365600eaa2d0bc083c82cd098c93dde5d55275, TASK217 133b09f65237f8cdd573738b1e3cafcf0fbc7781; 215元設計 96e1e0bd / blob aecc0bfe4f30d8bf38607cdaf0bb05738bfa3fb3.
numeric-input.ts 46686a1a19ef4ae978fea61f9f7e2fed74b5d01f, style.css 1be30d6c3c49b8a5343ba5418dc07096933b74fe, payroll-compact.ts c383988507542eb57be38907c62d54376fee2307, payroll.css e62499ab8b836f64ae57a84af33a68d9eebfda15, budget.css 8632c0fcaa60c07b71787d388313c404ca198c9d, src/styles.css 6049b987dfc6bc7e14aa6adcc14ce849e7521e25, numeric-fields.css c7bf830fb528ebc24b997260b7bb4dc81e22d574. take-home-view.ts 8c409499c51c74230d1ca3b7907c994ad868a799, take-home-sync-layout.ts b2633d4ee65c1bbfeed62e5e60d00f0719d6a5f5, take-home-current-context.ts c496ea0c85c66d34e94c3850daf7888343f8d2e0, plan.ts 5bf2ff7f444501f4bf2cc8958761d1f3d0211e97, display-estimate.ts 6e0e975f8b97c82144ca0456f475ac86c4568b4e, take-home-calculator.ts 55507d78fd17109808bf1a7d5cd8549e207c9ff5. sync.ts cad82d06475140daf0ace3b7cb8b575b7e2e866f, plan-display.ts 74cbc3db88149ee5c79b17fb9a5f4a7bf76c0c6d, linked-value.ts 7f56f8d06cf5624bcb9984e478d3064d132c8161, initial-projection.ts de1150a07ead200cadf3cd5e3c7316cc66b4a176, budget-view.ts 431c09a34b2276a881337add50402b56d2b51861, budget-sync-layout.ts f292ad9d436c0d7529f39fe0c71a17b072322301, overview.ts a109097ef024aae8cfd855411f0d51f33b47817b, state.ts 9ac2fc04e87068a6fd1a2d0faaab81dc9be58550.
現行同一グリッドセルと給与の既存flex枠：
```
2003 .sync-shell #details .numeric-control-row:has(> input + span) {
2004   display: grid;
2005   grid-template-columns: minmax(0, 1fr) auto auto;
2006   align-items: center;
2007   gap: 0.2rem;
2008 }
2009 .sync-shell #details .numeric-control-row > input:has(+ span) {
2010   grid-area: 1 / 1;
2011   width: 100%;
2012   min-width: 0;
2013   padding-inline-end: calc(var(--numeric-unit-width, 1em) + 0.45rem);
2014   text-align: right;
2015   font-variant-numeric: tabular-nums;
2016   appearance: textfield;
2017 }
2018 .sync-shell
2019   #details
2020   .numeric-control-row
2021   > input:has(+ span)::-webkit-inner-spin-button {
2022   appearance: none;
2023   margin: 0;
2024 }
2025 .sync-shell #details .numeric-control-row > input + span {
2026   grid-area: 1 / 1;
2027   justify-self: end;
2028   margin-inline-end: 0.35rem;
2029   white-space: nowrap;
2030   pointer-events: none;
2031   font-size: 0.75rem;
2032 }
277 .sync-editor .payroll-compact .payroll-value {
278   box-sizing: border-box;
279   display: flex;
280   flex: 1 1 auto;
281   flex-wrap: nowrap;
282   align-items: center;
283   justify-content: flex-end;
284   min-height: 44px;
285   border-radius: 0.4rem;
286   box-shadow: inset 0 0 0 1px #9db8b0;
287   background: white;
```
生年月日入力の出所（誤初期日を生成していない）:
```
1570       const planBirth = node(document, "label", "計算プランの生年月日");
1571       const planBirthInput = node(document, "input");
1572       planBirthInput.type = "date";
1573       planBirthInput.value = plan.birthDate ?? "";
1574       planBirthInput.addEventListener("change", () =>
1575         update(plan, (draft) => {
1576           draft.birthDate = planBirthInput.value || null;
1577         }),
1578       );
1579       planBirth.append(planBirthInput);
```
既存明示連携の底部ボタンはlegacy選択時の機能でもある:
```
196   const link = state.links.find(
197     (candidate) => candidate.targetId === targetId && candidate.active,
198   );
199   if (!link) return { status: "manual", valueYen: target.manualYen };
200   const source = state.takeHomePlans.find(
201     (candidate) => candidate.id === link.sourceId,
2513       if (
2514         target &&
2515         plan.active &&
2516         result.status === "complete" &&
2517         result.averageMonthlyTakeHomeYen !== null &&
2518         !activeLink
2519       ) {
2520         const link = node(document, "button", "家計の月間手取りへ連携");
2521         link.type = "button";
2522         link.addEventListener("click", () =>
2523           dispatch({
2524             type: "link-budget-income-to-take-home-plan",
2525             link: {
2526               id: options.createId(),
2527               targetId: target.id,
2528               sourceType: "take-home-result",
2529               sourceId: plan.id,
2530               field: "averageMonthlyTakeHomeYen",
2531               active: true,
2532             },
2533             referenceDate,
2534           }),
2535         );
2536         advanced.append(mark("budget-link", link));
```
src/modules/budget/budget-view.ts:767–857/960–1013 はpolicy切替・既存解除のみで新規明示リンク入口なし。tests/task-019-explicit-link.test.ts:70–404以降に当該既存処理の実テスト。原文の全撤去と非破壊制約が衝突するQ6。
## 現行の合成コード実行（実製品 runtimeと区別）
numeric-input.ts:65–92 readNumericStep実源抽出、min0 step1000:
```
blank minus => 空欄または継承値は増減できません。
0 minus => 次の値が入力範囲外です。
0 plus => 1000
```
前段 inherited blockerは:224–232で別に存在。現行初期stateの費用0/edited=false、表示projection130000の違いを抽出検証:
```
raw/sidebar expense -> UI projection expense
詳細初期0 -> 130000
簡易初期0 -> 130000
簡易保存180000 -> 180000
簡易明示0 (edited=true) 0 -> 0
詳細実費185000 (実カテゴリあり) 185000 -> 185000
income 267767: 初期sidebar267767 vs 家計簿137767; 180000 => 87767; 明示0=>267767; 185000=>82767
```
initial-projection.ts:110–178 canPreviewSimple/modelRows/initialBudget と budget.ts:138–240 の合成抽出（整数月額と等価算術/配分スタブ）、別のsource-extracted試験も同値。sync:323–339 は生stateのselectOverview、plan-display:72–115 とbudget-view:387–405/459–469 は表示用初期費用投影。実入力済みと明示0は一致、画面内仮モードや正式値の永続化はしない。本人データ個別原因未確認、実支出又は非active世帯の推測なし。
## 隔離Edge実測（設計時の部分再現）
実行担当はノートPCの隔離zipball Main1f04bc5。npm ci 149 packages successful。初回 build:sync は npm 子プロセスでnode PATHなしで停止、node実体絶対パスを使用してbuild成功。
```
npm ci added 149 packages in 5s
Vite v8.2.6 sync 102 modules, 435ms, dist/sync/assets/index-Db9bbMVq.css 80.70 kB, index-D5Rayjky.js 695.01 kB
16/16 routes (8 tabs x 1440/390), exit0
field counts (each width): [給与11, 手取り2, 家計簿16, NISA4, 返済12, 貯金19, ホーム0, 端末0]
{"id":"payroll-efficiency","label":"燃費","field":{"w":22},"unit":"km/L","position":"static","u":{"w":32},"textWidth":0,"contentWidth":14,"possible":18,"labelGap":22.4,"labelAlignment":"vertical"}
```
測定担当の報告（初期合成ルート、別セルspan混入のため実際の単位文字重なりを確定扱いしない）:
- 390家計簿11欄0.7px：カテゴリ名/説明/負担設定/本人割合・用途検索・カテゴリ/scope/状態絞り込み・並び替え・本人手取り連携方法/手取り。PC本人月間手取り0.7px、カテゴリ絞込9.5px、連携方法0px。
- 手取り賞与区分2px、給与計上元の手取り計画選択0px（PC/390）。
- NISA4欄4.9px、返済12欄4.9–5.5px、貯金表測定可能欄4.9–5.9px。給与通常10欄16.8–22.4px、燃費390px入力本体22px/表示領域14px/単位32px。
- 手取りの詳細条件：syntheticIncomeHistoryへ別テスト用payroll/planを置換→ルート0編集欄。2手目は既存take-home専用試験のupstreamHistory/payrollPlan/takeHomePlan関数を抽出してmanualへ補完→現行Mainの画面 #details=「再読込」、編集欄0。合成状態の受理未成立。既存環境・実データには接続していない。
結論：根因CSSと密着の現行実測は確認、依頼書にある手取り詳細6年額/年度/控除など条件付き入力の実測と、全画面の数値/単位/キャレットの衝突確定は未完了（測定抽出の別セル判定を修正し、現行Mainで合成認証/fixtureを成立させる必要）。これを実機合格と報告しない。現行再現の証拠門を設計票に残す。製品コード・本番・本人データへの変更なし。

## Sol Ultra一次監査（gpt-6.2-sol / ultra）
固定候補 b50e1e86e7c3b807164f2b1f48faec3537570a32、設計＋証跡2ファイルのみ。Drive A/Bを直接取得、Main 1f04bc58のTASK214〜217・該当ソース照合、先行正本96e1e0bd のR-48 3行が今回と完全一致。
6観点：①両原文とDelta（Bの構造＋詳細列、Aの家計簿、非目標）②既存共通numericControl/給与専用frame・ラベル・stepper・sticky実コード③住民税/手入力/明示0・年齢/計算適格性/保存不変④下流/サイドバー/legacyリンク・先行裁定⑤R-48・PC/390実測証拠と未測定の切り分け⑥対象外と裁定/独立レビュー。
初回必須1／任意1。必須：旧候補の『明示マイナスや年度不一致等は従来の停止/説明』は年度不一致も停止と読める。Main take-home-current-context.ts:453–512 は年度不一致で当年概算＋従来警告を続ける（strict :922–935とは別）。負値拒否、年度不一致時の保存値/年度維持と既存当年概算/警告、他適格性条件が満たされる限り下流継続、旧null+flag読み出しと明示空欄操作の区別を明文化し、受入へ追加。
Sol UltraのMain抽出照合：旧 null+flag／明示0は当年手入力、空欄は当年概算、年度不一致は stale-manual-estimate、自動モードの保持額は当年概算。現行式の数値/保存意味維持。
任意1：再計測時は測定コマンド・全項目の両幅値・環境/fixture ID・スクショ対応を無加工原本別添として保全。現証跡の要約と1行JSONは全項目列挙を代替しない。受入/証拠門に反映済み。
別途裁定6件（元5＋実コードから判明したlegacy明示関連付けQ6）および実測証拠ゲート1件は未解消、DRAFT固定可、READY不可。

## 一次再監査確定
固定候補 5efd81c625e0bd041eac14219848987951075d40。Sol UltraがGitHubから直接取得。設計票差分L23/58/69の3行のみ、年度不一致の当年概算継続・保存値不変・警告と下流、旧null+flagと明示空欄、無加工原本別添をすべて確認。前回R-48 3行完全一致、コミット差分は票＋証跡のみ。再監査必須0／任意0（初回必須1／任意1とも反映）、追加指摘なし。6裁定＋現行実測未解消の証拠門は別で残るためDRAFT維持。製品コード・本番に変更なし。

## 2026-12-31 裁定反映候補
[ぴぴ裁定6件・証拠門指示](https://app.slack.com/archives/C0CMHLCHN8M/p1798646803184269)。6年額ステッパー撤去、他欄不変；黄色2件非追従；DOB参考30歳のdate空欄＋直下文、未来/満0歳判定、非保存、生成経路別件；家計簿余り参照統一；PC2/390 1列；旧明示リンクだけ連携元指定。現行詳細の合成実測をREADYの前提として継続中。

## 2026-12-31 裁定文の一次照合
固定 79b23febbe1f526f34e09fa7ee9f406c2781f7d0 をSol Ultra直接照合：5裁定とDOBの空date/直下参考・非保存/未来/満0歳/別件/NISA不変、前回住民税修正は反映済み。必須1／任意0：不正な保存DOBを画面だけではなく、有効プロフィールが無い場合の当年概算の一時workingPlanでもnull相当とし、既存欠損時の介護非該当仮定・適格性判定・既存プロフィール優先、元の保存値・旧年の計算・NISA不変にする。仕様と受入へ明文化した。仮の成人日付は計算や保存に使用しない。

## READY前の現行実測の証拠門解消
固定 Main 1f04bc588af21e53fb7ed0ff3860d98c314c5109 をノートPC PCN-HN2402 の分離されたzipballで取得、npm ci、node tools/build-web.mjs/synthetic migration build。正規の tools/test-web.mjs + tools/test-take-home-layout-web.mjs の upstreamHistory / payrollPlan / takeHomePlan / writeState / open を使用し、/api/state と /api/diff-state の両方の正規fixtureを成立。従来の不成立した独自fixtureを再利用せず、同じ正規テストの隔離コピーに測定を追加した（製品ソース変更なし）。既存の合成fixtureの基準日 2026-12-21、給与月312345/通勤10000。手入力保険6欄、さらに residentTax.mode=manual-annual,assessmentYear=2026,annualResidentTaxYen=300000、健康300000・その他0・その他nullable4空欄の対照を表示。両幅 1440×844/390×844 実Edge headless。
- canonical全画面16行（8ルート×2幅）、住民税追加2行、別fixture返済2行、10欄個別フォーカス20行のUTF-8 JSONLを直接取得して検証。16+2 JSONL全行parse、全18 canonicalルートPOST0。フォーカス20/20 true、native number selectionStart/End=null、実caretピクセルは取得不能。前段のframe矩形重なり・canvas推定文字重なり・実画面目視と分ける。全10 manual suffix fieldで両幅の測定・フォーカスを実施。計測担当が全20フォーカススクショを隔離環境に保存し、下表へ代表4枚と手取り詳細全体2枚を固定。本人の実数値・本番・既存作業木を変更していない。
- 1440：社会保険6年額・住民税年額・iDeCo・その他所得控除 626.0625px²、住民税年度417.375px²のinput/unit矩形交差。推定文字交差0。
- 390：同様の10欄枠交差。6保険欄content幅68.6px、健康300000/その他0のcanvas推定交差0.79375px、4空欄の推定0。住民税年度content138.8px、年額/iDeCo/その他所得控除106.8px、推定文字交差0。健康focusの390実画像で数値末尾と単位ほぼ密着、PCは約15px余裕。住民税年額300000と円／年はPC/390約15pxの余白、年度2026も分離、今回fixtureで住民税の目視重なりは再現せず。点滅caretの位置やglyphのピクセル交差までは断言しない。
- 390の手取り詳細の現行2列、下段大型ステッパー、上端stickyに背景見出しが見切れる状態、住民税の二重バッジ/説明、手入力設定ボタン/チェック/0円確認は実画像で確認。給与、家計簿、貯金の個別測定と密着は設計票表および全画面rawに固定。
- 返済0欄のcanonical fixtureは「返済機能なし」を意味しない。先行合成fixtureの返済12欄×PC/390を別rawに固定。単位はラベル内、gapは4.9〜5.5px。生ログ中の単位未検出は隣接spanなし、複合型/単位ラベルと区別。

### 無加工生ログと再現ファイル（既存素材だけ、証拠として固定）
| 証拠 | Git blob | SHA256／備考 |
|---|---|---|
| [raw-exact.jsonl](REQ-20261231-0044-PFP-01-raw-exact.jsonl) | 9484f2d54bc0a411bbd7783682a169d3eb8899ee | 87D4F6D42EAB60418A4EED70143F15241ADDEFF1F4E6F0ED68EA71BA2E9F0481、86776 bytes、16行 |
| [raw-resident.jsonl](REQ-20261231-0044-PFP-01-raw-resident.jsonl) | 77ed63ca27bb06ac1537df8ed85cdd1a02ff4075 | 47710E7DC8D0D13DBFCCF92CEF85008F3B24651C389CFB076350EEF5B40A3F63、21699 bytes、2行 |
| [raw-focus.jsonl](REQ-20261231-0044-PFP-01-raw-focus.jsonl) | 07a14fe9fb1f1f6de03188c82e065a9c5be4433e | 7013FA381779D1FA154F87071D84C8798DD04D238D972D3C9916F6FC96F712F3、9229 bytes、20行 |
| [raw-repayment.jsonl](REQ-20261231-0044-PFP-01-raw-repayment.jsonl) | 946b790ccff0e4409f30d5934a8e209f3d8fcdce | 先行fixtureの生測定2行 |
| [手取り全体 PC](REQ-20261231-0044-PFP-01-take-home-1440.png) | af1354c70d0dad64f38491b34f67dcca4574992c | canonical詳細表示 |
| [手取り全体 390](REQ-20261231-0044-PFP-01-take-home-390.png) | acf90f5cc4c8ae2f5b0df8a5077c7f99fc52b1a2 | canonical詳細表示 |
| [健康保険focus PC](REQ-20261231-0044-PFP-01-health-focus-1440.png) | afb753e77de8663b5fc3d279e9edbe0ae65e7ee0 | BA1EE155E85AF54199473649F16670FC57A96979967196ACC32F0401F6131945、98870 bytes |
| [健康保険focus 390](REQ-20261231-0044-PFP-01-health-focus-390.png) | 901f3a1e701fcc3e058ed80e4ec580805aa3642d | 3E77E8DB490AD32C670B17D199F6B91061C1B9977F4BC9BA212DAC59BE785F2F、67062 bytes |
| [住民税年額focus PC](REQ-20261231-0044-PFP-01-tax-focus-1440.png) | 64d9369d4aac8dfcbeb491cc1466480b1456b14f | B8C4D05610496E64B9F2F81C9A7A0C63B27E0EF16CB36CFF0424BF4349746EF3、93506 bytes |
| [住民税年額focus 390](REQ-20261231-0044-PFP-01-tax-focus-390.png) | e9888ef3a400246c835d8bf67d1c850bd2272ef6 | D69D452ED2A5D81694B628B4D4713A19F3E498A5573A36D971EBD59E1F601F43、62774 bytes |
| [fixture instrumented](REQ-20261231-0044-PFP-01-audit-exact-takehome.mjs) | 6773b4bac5da41c3a27118e0896f075aa8aff18e | 933043F896315E682BB939FFFBA072F4BFC55FE460BD6FCEC41438D27673020C、70349 bytes |
| [server harness](REQ-20261231-0044-PFP-01-audit-exact.mjs) | 9ff9026463a537d1b5dceb948188bb04dc01255e | 52ADD02CB8A16687684CFDD2AFB189BCCAD7EED1BB9D9E7E078F131074DA1ACA、195530 bytes |
再現（隔離コピーのみ）：exact Main zipball、npm ci、node tools/build-web.mjs、dist/test-only/migration.mjs を既存手順でbuild、添付2つの計測用コピーを同じ相対importが成立する tools/audit-exact.mjs・tools/audit-exact-takehome.mjs として使用。TAKE_HOME_SCREENS に合成専用dir、node tools/audit-exact.mjs --take-home-layout。添付の最終instrumented版は20フォーカス版、全16ルート版と住民税版は同じcanonical fixtureをroute loop/ resident valuesで分岐した別観測。測定生ログはそれぞれ別ファイルの原本のまま。プロジェクトの実行対象スクリプトに上書きしない。
この実測証拠門で現行詳細合成の表示成立と全条件の欄の生測定を確認（製品修正後のR-48合格ではない）。Safari実機比較、計算保存の回帰、文字重複ゼロは実装受入へ。裁定6点を反映しSol Ultra再監査・独立設計レビューへ。

## Sol Ultra一次再監査最終（2026-12-31）
固定候補 6edd1c0e1bad4221fe1f9d17705363e7593eb74d（design blob ac1b8c6c8cf34f3afb3161ac1f409af6ac1d612d）を直接読取。Main保持・DOB必須修正L26/L83（不正日付の当年workingPlan null、プロフィール優先、参考30歳非投入・非保存、NISA/旧年不変）確認。四種rawを直接取得し全40行parse＝16 canonical（8ルート×2）＋住民税2＋返済2＋focus20。18 canonical/住民税POST0、手取り14/16欄×両幅、suffix10/10枠の交差と20/20 focused=trueを独立集計。PC/390の健康・住民税focus実画像4枚を閲覧し、390健康末尾/単位ほぼ密着、他は余白、巨大stepper/住民税重複/上端見切れを確認。native caretは位置nullのため非断定を明記。証拠門＝合成表示成立＋全項目実測生ログ取得の要件を満たす（修正製品の合格やSafari実機とはしない）。再監査必須0／任意0。貯金表の月別12は固有月12、2026-12が別枠で生ログ13入力枠交差なので、表現を12か月分・13枠に明確化（設計/受入の意味変更なし）。独立設計レビューへ。

## 独立設計レビュー確定（2026-12-31）
GPT-6.2 Astra / Medium、固定 1fe45cf67359e1d8f9af4797a42507090f3d8e45 を読取り専用で照合。必須0件／任意0件、READY可。正本2版・裁定6件・固定MainとTASK214–217・証跡16+2+2+20を照合。PC/390の10欄×2のフォーカス実測あり、native caretの厳密座標は取得不能と明記され推定との混同なし。DOBは未設定/不正/未来/満0歳を空欄＋参考表示、参考日を非保存・計算根拠にしない。住民税0/旧flag/年度不一致、旧方式の連携、サイドバー投影、6欄限定ステッパーとR-48に矛盾なし。実装・実機合格の判定ではない。
READY化の差分は状態・レビュー結果記載のみ。製品コード変更・本番・発注なし。
