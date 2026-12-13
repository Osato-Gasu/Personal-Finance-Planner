# 全体設計 v0.3

## 1. 設計原則

1. UI、ドメイン計算、制度ルール、保存を分離する。
2. 連携値を複製せず、正本への参照から導出する。
3. 制度値をコードへ散在させず、有効期間付きルールとして管理する。
4. 計算できない条件を推測で補完しない。
5. インポートとマイグレーションは検証後に一括反映する。
6. 各マイルストーンを単独で実行・テスト可能にする。

## 2. 技術構成（従来のローカル入口）

| 項目          | 採用                            |
| ------------- | ------------------------------- |
| Build         | Vite                            |
| Language      | TypeScript                      |
| UI            | HTML、CSS、Vanilla DOM API      |
| Routing       | hash route                      |
| Test          | Vitest                          |
| Lint / Format | ESLint、Prettier                |
| Storage       | localStorage behind repository  |
| Chart         | MVPでは表・数値表示、後続で選定 |
| Backend       | なし                            |
| Build output  | standalone `dist/index.html`    |

UIフレームワークを導入しない。状態管理・ルーティングも必要最小限のプロジェクト内実装とする。ただし独自フレームワーク化はしない。

### 2.1 開発sourceとstandalone build

開発sourceは`index.html`、`src/**/*.ts`、`src/**/*.css`と必要なmoduleへ分離し、手作業で1枚HTMLへ統合しない。`npm run dev`は開発用Vite serverを使用する。

`npm run build`はsingle-file build処理により、application JavaScript、CSS、必要な静的assetを`dist/index.html`へinlineする。build outputには`<script src>`、外部stylesheet、modulepreload、実行時dynamic import、絶対pathを残さず、複数chunkや外部assetを実行に要求しない。end userはHTMLをダブルクリックして`file://`で起動でき、HTTP server、Node.js、npm、runtime CDN、外部networkを必要としない。

end user向けの通常起動fileは常設main folder直下の`Personal-Finance-Planner.html`とする。root launcherはstandalone buildから決定的に同期し、手編集しない。source buildに対するfreshness checkをCI gateとし、launcher単体を空白・日本語pathへコピーしたportable browser testでも検証する。

portable browser testは生成HTMLだけを空白・日本語を含む一時folderへコピーし、system Chromium browserで6 route、hash正規化、navigation、history、reload、console／page error、runtime request、same-path localStorageを動的に検証する。

## 3. モジュール境界

```text
app
├─ router
├─ store
├─ actions
├─ selectors
└─ calculation-pipeline

modules
├─ overview
├─ payroll
├─ take-home
├─ budget
├─ investments
├─ life-plan
└─ settings

domain
├─ money
├─ household
├─ payroll
├─ budget
├─ income-tax
├─ resident-tax
├─ social-insurance
├─ nisa
├─ ideco
├─ life-plan
└─ investment-projection

rules/jp
data
ui
```

`modules`は画面とユースケースの組み立てを担当する。計算式を置かない。`domain`はDOM、localStorage、現在時刻、ネットワークへ依存しない純粋関数を基本とする。

## 4. ルーティング

```text
#/overview
#/payroll
#/take-home
#/budget
#/investments
#/settings
```

未知routeと旧`#/life-plan`は`#/overview`へ置換する。ライフプランUIはOverview内へ合成する。route変更はブラウザ履歴へ反映し、描画前に必要なState selectorを実行する。

## 5. 状態管理

単一`AppState`をStoreで保持する。

- `getState()`
- `dispatch(action)`
- `subscribe(listener)`
- `select(selector)`

Reducerまたは同等の一方向更新を使う。UIからStateオブジェクトを直接変更しない。保存は有効なState遷移後にRepositoryへ委譲する。

`take-home-support`をTake-home対応年のdependency-lightな単一authorityとし、calculator、新規plan作成、UI、binding validation、automatic bindingが同じ定義を参照する。現在の対応年と既定年は2026年である。

新しい計算手取りplanの`add-take-home-plan`遷移は、対象年がTake-home対応年であり、同一人物・同一年のactive`PayrollPlan`がexact 1件の場合だけ`TakeHomeCompensationBinding`も同じnext stateへ追加する。Repository保存が成功してからplanとbindingを一括publishし、失敗時はどちらもpublishしない。0件、複数、または非対応年ではbindingを追加しない。runtime selectorはpersist済みbindingだけをauthorityとし、未binding planを暗黙に自動連携しない。

新規`createInitialState()`は既定2 IncomeTargetの`BudgetIncomePolicy`を`auto-take-home`で作る。一方、migrationはlegacy authority境界であり、v7→v8のpolicy/bindingは空配列のままにする。

## 6. 計算パイプライン

循環参照を防ぐため順序を固定する。

```text
1. 対象人物・対象年月を解決
2. 給与計画から総支給を導出
3. 制度ルールを解決
4. iDeCo掛金上限を検証
5. iDeCo控除を含む税・社会保険を計算
6. 法定控除後手取りを計算
7. 生活費と個人別負担額を計算
8. NISA・iDeCoの現在拠出を観測
9. 投資後残額を計算
10. 将来資産を計算
11. 警告・未対応項目を集約
```

総合サマリーは他画面の表示済み文字列を参照せず、同じDomain selectorから再計算する。

## 7. 値の連携

連携先へ金額をコピーしない。

```text
LinkedValue
- sourceType
- sourceId
- field
```

例:

```text
budget.incomeSource
  -> sourceType: takeHomeResult
  -> sourceId: income-plan-self-2026
  -> field: averageMonthlyTakeHomeYen
```

リンク元更新時はStore再計算で即時反映する。リンク切れは0円へ黙って変換せず、`broken-link`警告として計算を不完全状態にする。

## 8. 二重計上防止

`ExpenseItem.kind`を次に分離する。

- `living-expense`
- `asset-contribution`

NISA・iDeCoから生成する拠出は`asset-contribution`であり、生活費集計へ入れない。連携項目には一意な`sourceType + sourceId`を付け、同一sourceの重複生成を拒否する。

名称・金額・カテゴリの類似判定は正本の重複防止には使わない。手入力で似た項目がある場合は補助警告に限る。

## 9. ライフプラン投影

`src/domain/life-plan.ts`はDOM、storage、network、現在時刻へ依存しない。保存済み`baseReferenceDate`で`selectOverview`を実行し、世帯の投資後手残りを正本として参照する。保存済み`projectionStartYear`から全暦年行を生成し、UIの現在日付は未保存の候補値にだけ利用する。

月額×12、イベント収支合計、期首から期末への各演算はsigned safe integerを検証する。null前提を0へ変換せず、範囲外では誤解を招く後続行を生成しない。`src/modules/life-plan/life-plan-view.ts`はフォーム、local編集buffer、DOM描画とStore dispatchだけを担当する。

`src/domain/life-plan-assets.ts`はTASK-014の`selectLifePlan()`を変更せずに合成する。activeな`state.members`を正本として人物ごとに最大1件のactive NISA・iDeCoを解決し、既存public calculatorと同じ内部評価経路が返す未丸め月次accumulatorの観測点から正確な`YYYY-12`だけを採用する。観測用の丸め値を翌月残高へ戻さない。

iDeCoの評価contextはselector呼出しごとに保存済み`baseReferenceDate`とその年から1回だけ作り、全人物・全投影行で固定する。年末月は投影点の選択だけに使い、税年・基準日を変更しない。

同selectorは同じ基準日の`selectOverview()`人物別NISA・iDeCo拠出を固定月額baselineとし、投影開始年1月から各行末までの実計画拠出を人物・domain別に比較する。実計画側はNISAの定期拠出と該当月追加購入、iDeCoの対応済み固定月額期間だけを扱い、iDeCo口座内月額費用を外部拠出へ含めない。最初の不一致または判定不能をselector-owned warningとして保持し、その後の合計authorityを回復させない。これはTASK-014を置換するdynamic cashflow engineではない。

年末現預金が非負、両投資小計がauthoritative、拠出整合性が継続し、安全整数加算が成功した場合だけ金融資産合計を返す。負の現預金、投資失敗、範囲外ではcomponentを保持できても合計はnullとする。年次投影、観測点、warningはruntime derivedであり保存しない。

## 10. 制度ルール解決

`RuleResolver`はdomainと対象日を受け、有効期間が一意に一致するruleを返す。

```text
resolve(domain, targetDate, context)
```

- 一致0件: `missing-rule`
- 一致2件以上: `overlapping-rule`
- 一致1件: 計算へ渡す

登録済み最新ルールの将来継続は既定で行わない。利用者が明示的に仮定モードを有効にした場合だけ、警告付きで実行する。

## 11. 保存

`StorageRepository`だけがlocalStorageへアクセスする。

current schemaはv10、current storage keyは`personal-finance-planner:state:v10`とする。v10が存在する場合はparse失敗をfail closedとし、旧keyへfallbackしない。v10がなくv9以下が存在する場合だけ決定的なmigrationを実行し、legacy bytesを保持したままv10をatomic saveする。v9→v10では各`PayrollPlan`へ`legacy-monthly` modeと日額800円だけを追加し、旧月額、`commutingFuelEstimate`、賞与metadata、binding、他domainを変更しない。

### 11.1 TASK-016 連携DAG

`PayrollPlan`は対象年を2026年へ制限せず、`calculatePayroll()`で複数年のgross-pay derived resultを作る。activeな`TakeHomeCompensationBinding`が同一人物・同一年かつTake-home対応年を指す場合だけ、一時的な月次`TakeHomePlan`へ適用する。非対応年はgross-pay-onlyとして保存を維持し、binding selectorへ提示しない。persist済み手取り入力は書き換えない。既存iDeCo控除連携はこの一時planへ適用した後も同じcalculator pathを使う。

TASK-018の通勤手当authorityはdomainのsingle selectorに限定する。`legacy-monthly`は旧月額、`car-daily`は平均出勤日数×日額のBigInt half-up、`none`は0円を返し、`calculatePayroll()`と給与→手取りは必ずその結果だけを使う。ガソリン見積はpractical-income表示に隔離し、`none`はfuel completenessより先に通勤手当・ガソリン・通勤収支を0へshort-circuitする。UIはlegacy checkboxをmixedとして表示し、明示操作までmodeを保持する。

給与画面は`getReferenceDate()`を1回だけ読み、`role === "self"`と現在年へ候補を限定してselected ID、active、先頭の順に解決する。候補なしでは新規recordを追加し、相手・過去年recordを再利用しない。年間賞与欄は既存`bonuses[]`合計のadapterであり、未変更時は配列を保持、1件変更時は`grossYen`だけを変更、複数件変更時はdispatch前の明示確認後だけ現在日の1件へ置換する。

`BudgetIncomePolicy`のauto modeは基準年の唯一のactive計算手取りを解決し、従来modeは既存`LinkDefinition`／manual authorityを完全に維持する。`selectInvestmentFundingContext()`は`BudgetSummary`とNISA/iDeCoの当月拠出観測だけを読み、将来投影calculatorを呼ばず、planを変更しない。この一方向DAGをOverviewが合成する。

```text
load()
save(validState)
export()
validateImport()
commitImport()
```

保存単位はAppState全体とし、書込前にserialize可能性・schema version・invariantを検証する。保存失敗時はメモリ上の操作を維持してエラーを表示し、成功したと誤表示しない。current schemaが壊れている場合はlegacyへ黙ってfallbackして上書きしない。

schema v1の表示名はLF、CR、CRLFを含む既存値をlosslessに保持する。single-line input用の編集bufferとpersisted compatibility valueを分け、画面表示、rerender、route変更、reload、名前と無関係な保存ではDOM正規化値をStateへ書き戻さない。

`file://`利用時は同一file pathでlocalStorageを再利用する。HTMLの移動・folder名変更・file名変更ではbrowser origin相当の保存領域が変わる可能性があるため、移動前のJSON backupを案内する。

### インポート

```text
read bytes
-> finite size limit
-> JSON parse
-> schema selection
-> migration in memory
-> schema validation
-> invariant validation
-> preview
-> user confirmation
-> atomic replacement
```

preview前、confirmation前、cancel、途中失敗時に現行データとstorage bytesを変更しない。unknown objectをblind mergeせず、成功時だけAppState全体をatomic replacementする。

### TASK completion local-main flow

通常のTASK実装は専用worktreeで行い、常設main checkoutを実装に使用しない。TASK完了は、review APPROVED、release/completion stateのorigin/main統合、origin/main exact CI SUCCESS、cleanな常設mainのfetch + fast-forward only同期、root launcher freshness・portable smoke、完成commit reachability、cleanなTASK worktreeの安全な`git worktree remove`と`git worktree prune`、completion sync正本更新までを含む。

mainまたはTASK worktreeがdirty/untracked、main folderを一意に特定できない、fast-forward不能、完成commitがorigin/mainから到達不能、未解決operationがある場合はBLOCKEDとする。reset、stash、clean、restoreによる差分破棄、rebase、history rewrite、force push、filesystem先行削除は禁止する。

## 12. セキュリティ・プライバシー

- 初期版は外部送信しない。
- ユーザー入力は`textContent`等で描画する。
- JSONインポートにサイズ上限を設ける。
- prototype pollutionを避け、未知キーをそのままmergeしない。
- 制度source URLは許可された`https`文字列として表示する。
- CSPは静的配信環境と整合する範囲で導入する。

## 13. 推奨ディレクトリ

```text
src/
├─ main.ts
├─ app/
│  ├─ app.ts
│  ├─ router.ts
│  ├─ store.ts
│  ├─ actions.ts
│  ├─ selectors.ts
│  └─ calculation-pipeline.ts
├─ modules/
│  ├─ overview/
│  ├─ budget/
│  ├─ take-home/
│  ├─ investments/
│  └─ settings/
├─ domain/
│  ├─ money/
│  ├─ household/
│  ├─ budget/
│  ├─ income-tax/
│  ├─ resident-tax/
│  ├─ social-insurance/
│  ├─ nisa/
│  ├─ ideco/
│  └─ investment-projection/
├─ rules/jp/
├─ data/
├─ ui/
└─ styles/

tests/
├─ unit/
├─ integration/
├─ rules/
└─ fixtures/
```

## 14. M1アーキテクチャスパイク

本機能を大量実装する前に次だけを縦断実装する。

1. 2人物の最小State
2. hash route
3. StoreとlocalStorage Repository
4. 有効期間付きfixture RuleResolver
5. 手取り結果のfixtureを家計へリンク
6. iDeCo fixtureを手取り計算へ参照
7. NISA・iDeCo拠出を生活費と分離
8. リンク元更新による自動再計算
9. リンク解除によるmanual切替
10. export/importの検証後置換
11. standalone single HTML buildと`file://`実browser検証

実税率や完成UIはスパイクに含めない。以下を自動テストで証明する。

- 循環参照しない。
- stale copyを保持しない。
- 同一sourceを二重計上しない。
- rule境界日で選択が変わる。
- import失敗で現行Stateが変わらない。
- HTML単体を別folderへコピーしても6 routeとsame-path保存が動作し、runtime network requestが発生しない。

## Web 版の入口（TASK-109）

従来の npm run build、通常バッジ、単一 HTML と Windows の保存契約は維持する。Web 版は npm run build:web で別途 dist/web に生成する。単一 HTML の再ビルドで dist が初期化されるため、両方を作る場合は Web を後にする。配信単位は dist/web のみ。Vite の標準モジュールと CSS、manifest、アイコン、sw.js を同じオリジンのルートに置き、HTTPS または試験用 loopback で /#/ と /#/device を開く。旧入口の保存層を起動しない。

静的シェルはビルド時の一覧と SHA-256 が一致した成功応答だけを保存し、ナビゲーションはネットワーク優先。新しいワーカーの有効化で旧シェルだけを撤収する。API・認証画面・資格情報・閲覧副本はシェルに含めない。認証経路のない通常 Web ビルドでは副本を作成・表示しない。

npm run test:web は別の dist/synthetic に合成セッションを組み込んで隔離試験する。合成版だけが専用端末での明示選択後、確定版番号・同期日時・残高を専用の localStorage キーに保持する。切断時はその副本だけを閲覧でき、編集・送信予約はない。接続中に認証が不明なら非表示、拒否・サインアウト・無効化で消去する。切断中の遠隔消去はできない。実認証・同期・配備および実データの取扱いはこの入口に含めない。

## 本人専用Webの同期（TASK-110）

専用ビルド dist/sync だけが同一オリジンの /api/state、/api/import、/api/save、/api/restore を使用する。Accessを本人限定に設定し、Workerが静的配信を含む全リクエストでHTTPSホスト、Access署名鍵、発行者、対象アプリ、期限、本人を照合する。更新はOrigin一致とJSON、If-Matchを要求する。共有キャッシュに応答を保存しない。サービスワーカーはハッシュ一致した静的ファイルだけを保存する。旧HTML・通常Web・試験ビルドは本人用APIに接続しない。

## 貯金シミュレーション（TASK-111）

AppState v10 の任意項目 savingsScenarios は要素1件。未設定の新規・既存データは savingsFor で本人、自動、警告値0円の初期1件を得る。明示保存前に元JSONを変えない。対象メンバー、開始設定、警告値、ルール、月別スナップショット、単発だけを保存・同期する。自動参照の実績値、生成行、集計は含めない。旧スキーマへの混入は拒否する。

src/domain/savings.ts は時刻・通信・保存に依存しない。ルールIDごとに対象年月以下の最新 effectiveFrom を採用し、改定の追加・置換は次の予約を境界とする。停止は isActive=false。月別はルールIDと年月で一意とし、改定とは独立に保存する。月次の direct は非負整数円、breakdown は空でない1階層の明細だけを持つ。単発は実在日と直接金額を持つ。入力額・合計・残高は安全整数円に限定し、重複キー、未知フィールド、不正日付を拒否する。同日同種別はルール、単発の順、次にID文字列の昇順で固定する。
