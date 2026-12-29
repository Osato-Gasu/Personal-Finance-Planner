# データモデル v0.3

## 1. 基本型

```ts
type Yen = number;          // 0以上の安全な整数
type SignedYen = number;    // 手残り等、負数を許可する安全な整数
type BasisPoints = number;  // 0..10000
type ISODate = string;      // YYYY-MM-DD
type YearMonth = string;    // YYYY-MM
type EntityId = string;
```

小数円を永続化しない。割合50.0%は`5000`として保存する。運用計算の内部小数は結果確定時に円へ丸める。

## 2. AppState

```ts
interface AppState {
  schemaVersion: 10;
  activeRoute: RouteId;
  members: HouseholdMember[];
  payrollPlans: PayrollPlan[];
  takeHomePlans: TakeHomePlan[];
  takeHomeCompensationBindings: TakeHomeCompensationBinding[];
  incomeTargets: IncomeTarget[];
  budgetIncomePolicies: BudgetIncomePolicy[];
  links: LinkDefinition[];
  budget: BudgetState;
  contributionSources: ContributionSource[];
  nisaPlans: NisaPlan[];
  investmentScenarios: InvestmentScenario[];
  idecoPlans: IdecoPlan[];
  backup: BackupMetadata;
  lifePlan: LifePlanState;
}
```

current正本はschemaVersion 10とする。schema v9はTASK-017 shapeを凍結し、v9→v10では各`PayrollPlan`へ通勤手当modeと日額だけをadditiveに追加する。旧月額、通勤燃料、賞与metadata、binding、他domainは変更せず、既存v1～v9 migrationの意味を変更しない。

### 2.1 TASK-016～TASK-018追加shape

```ts
interface CommutingFuelEstimateInput {
  averageWorkdaysPerMonthTenths: number | null; // 0.1日
  roundTripDistanceKmTenths: number | null; // 0.1km
  fuelEfficiencyKmPerLiterTenths: number | null; // 0.1km/L
  gasolinePriceYenPerLiter: number | null; // 1円
}

type CommutingAllowanceMode = 'legacy-monthly' | 'car-daily' | 'none';

interface PayrollPlan {
  id: string;
  memberId: string;
  targetYear: number;
  active: boolean;
  baseMonthlyYen: Yen;
  taxableAllowanceMonthlyYen: Yen;
  averageMonthlyOvertimeMinutes: number;
  scheduledMonthlyMinutes: number;
  overtimeRateBasisPoints: number;
  monthlyNonTaxableCommutingYen: Yen;
  commutingFuelEstimate: CommutingFuelEstimateInput;
  commutingAllowanceMode: CommutingAllowanceMode;
  nonTaxableCommutingAllowanceYenPerWorkday: Yen;
  bonuses: BonusPayment[];
}

interface TakeHomeCompensationBinding {
  takeHomePlanId: string;
  payrollPlanId: string;
  active: boolean;
}

interface BudgetIncomePolicy {
  targetId: string;
  mode: 'auto-take-home' | 'legacy';
}
```

同一人物・対象年のactive`PayrollPlan`は最大1件、計算手取りのactive bindingは最大1件、policyの`targetId`は配列内で一意とする。bindingは同一人物・対象年の既存recordだけを参照し、active bindingの対象年は単一のTake-home supported-year authorityに含まれなければならない。非対応年の`PayrollPlan`は削除・変換せずgross-pay-only recordとして保持する。policyは既存`IncomeTarget`だけを参照し、派生給与集計と`InvestmentFundingContext`は永続化しない。

新規`createInitialState()`は本人・相手の既定IncomeTargetそれぞれに`auto-take-home` policyを作る。新しい計算`TakeHomePlan`の既定年はTake-home supported-year authorityから導出する。追加Store遷移は、その対応年について同一人物・同一年のactive給与計画がexact 1件の場合だけbindingも同じnext stateへ追加する。0件、複数、または非対応年では追加しない。これらは新規通常フローのdefaultであり、v7→v8 migrationは引き続き`takeHomeCompensationBindings: []`と`budgetIncomePolicies: []`を生成してlegacy bytes/authorityを保つ。v8→v9は既存Payroll、賞与metadata、binding、他domainを保持し、燃料4項目をすべて`null`で追加する。v9→v10は全planを`legacy-monthly`、日額800円で追加し、旧月額と燃料4項目をbyte-equivalentに保持する。

`monthlyNonTaxableCommutingYen`は`legacy-monthly`でだけauthorityとし、`car-daily`と`none`では互換bytesとして保持する。`car-daily`は非nullの平均出勤日数を必須とし、`none`と`legacy-monthly`はnullの燃料詳細を保持できる。新規給与planは`none`、日額800円、旧月額0円、燃料4項目nullとする。通常UIは明示checkbox操作なしに`legacy-monthly`を離れず、OFFでもcar関連値を削除しない。

### 2.2 賞与の社会保険区分（TASK-071）

計算用手取りプランにだけ任意の `bonusInsuranceConfirmation`（区分と確認対象の照合キー）を保存できる。旧データに項目がなければ未確認。区分確認を支給行のフラグから復元せず、閲覧・試算のみでは書き込まない。入力や勤務先前提、連携元が変わったら確認済みとして扱わない。社会保険料の年額手入力・移行済み手取りの手入力値は従来どおり保持する。schemaVersion と既存の移行条件は変更しない。

給与連携の正額賞与が1件で通常賞与の区分のときだけ、`bonusInsuranceConfirmation` の照合キー文字列の末尾に、改行と `single-payment:` に続けて任意の確認記録（JSON）を付ける（TASK-191）。内容は `paymentConfirmed`（実際の支給日と金額）、`yearConfirmed`（対象年はその1件だけ）、任意の `priorTotalYen`（1〜3月の支給で確認した前年累計額）。照合には改行より前だけを使う。欠損・読めない記録は未確認として扱い、保存データ全体は受け付ける。キーが変わる保存（給与の差分保存 `/api/diff` を含む）と同じ版で消し、復元・初回取込・バックアップ取込では引き継がない。項目も schemaVersion も増やさないので、記録を知らない旧版も保存データをそのまま読め、旧版では区分が未確認の扱いになる。

手取り側の賞与行に任意項目 `paymentDetails` を保持できる。給与側の単一正額行を保存用に複製する場合、額面は保持し、実支給の裏付けがないことを `unverified` で残す。直接入力で実際の支給日と金額を保存した行は `entered` を持つ。旧保存の項目欠落はそのまま保持し、実支給の出所を区別できない単一行を自動計算するときだけ再入力を求める。

## 3. ライフプラン

```ts
interface LifePlanState {
  baseReferenceDate: ISODate | null;
  projectionStartYear: number | null;
  startingLiquidAssetsYen: Yen;
  projectionYears: number; // 1..60
  events: LifePlanEvent[];
}

interface LifePlanEvent {
  id: EntityId;
  name: string; // trim済み1..80
  kind: 'income' | 'expense';
  startYear: number; // 1..9999
  endYear: number; // startYear..9999
  annualAmountYen: Yen;
  memo: string; // 0..500
  active: boolean;
}
```

`baseReferenceDate`は上流の投資後手残りを計算する固定日、`projectionStartYear`は`startingLiquidAssetsYen`が1月1日に属する暦年であり、別の時間anchorとして保存する。derivedな月額・年額・年次行は永続化しない。

TASK-015の投資年次値、人物別小計、拠出整合性finding、warning、金融資産合計もruntime derivedであり、`LifePlanState`またはbackupへ保存しない。投資年次値は`domain`、`memberId`、`sourceId`、正確な`endpointMonth`、authority status、残高・元本・運用損益を持つ。未設定だけが残高0円を持ち、active計画の`complete`以外はnullとする。年末現預金が負、拠出不一致・判定不能、投資残高非authoritativeまたは安全整数加算失敗の場合、金融資産合計はnullとする。

## 4. 人物

```ts
interface HouseholdMember {
  id: EntityId;
  role: 'self' | 'partner';
  displayName: string;
  birthDate?: ISODate;
  residencePrefecture?: string;
  active: boolean;
}
```

`self`は常に1件。`partner`は最大1件。同棲モード解除時もpartnerデータを削除せずinactiveにできる。

schema v1由来のotherwise-validな`displayName`はLF、CR、CRLF、前後空白、50文字超を含み得る。migrationと通常表示では文字列をlosslessに保持し、UIのsingle-line編集bufferとpersisted valueを区別する。明示的な編集・保存時だけ新しい入力制約を適用する。

## 5. 手取り計画

```ts
interface IncomePlan {
  id: EntityId;
  memberId: EntityId;
  targetPeriod: YearMonth;
  inputMode: 'annual' | 'monthly';
  annualSalaryYen?: Yen;
  monthlySalaryYen?: Yen;
  bonuses: BonusInput[];
  nonTaxableCommutingAllowanceYen: Yen;
  previousYearIncomeYen?: Yen;
  deductionSettings: DeductionSettings;
  socialInsuranceSettings: SocialInsuranceSettings;
}
```

```ts
interface SocialInsuranceSettings {
  healthInsuranceMode:
    | 'kyokai-kenpo'
    | 'manual'
    | 'unsupported-uncomputed';
  prefecture?: string;
  manualAnnualPremiumYen?: Yen;
  employmentCategory?: string;
}
```

組合健保・共済等を`kyokai-kenpo`として保存してはならない。

TASK-215 の項目別の保険料概算、給与年額賞与の計算上の支給月、補完額の由来、雇用・加入の仮定と画面内の確認は計算用。2026年の保存方式で既定値の true は画面内の確認を示さず、明示的な false は既存の対象外条件として扱う。保存する計算方式・手入力の金額・null・賞与明細はそのまま保持する。

## 6. 家計

```ts
interface BudgetState {
  mode: 'detailed' | 'simple';
  globalSelfShareBasisPoints: BasisPoints;
  simpleMonthlyExpenseYen?: Yen;
  categories: BudgetCategory[];
  items: ExpenseItem[];
  incomeLinks: MemberIncomeLink[];
}
```

```ts
interface BudgetCategory {
  id: EntityId;
  name: string;
  description?: string;
  shareMode: 'inherit' | 'custom';
  selfShareBasisPoints?: BasisPoints;
  sortOrder: number;
  active: boolean;
}
```

```ts
interface ExpenseItem {
  id: EntityId;
  categoryId?: EntityId;
  purpose: string;
  kind: 'living-expense' | 'asset-contribution';
  scope: 'shared' | 'self' | 'partner';
  amountYen: Yen;
  cycleValue: number;
  cycleUnit: 'day' | 'week' | 'month' | 'year';
  occurrencesPerCycle: number;
  shareMode: 'inherit' | 'custom';
  selfShareBasisPoints?: BasisPoints;
  source: ValueSource;
  memo?: string;
  active: boolean;
}
```

`asset-contribution`は通常のカテゴリCRUDから手入力できない。NISA・iDeCo計画から導出する表示専用項目とする。

## 7. 資産形成

```ts
interface InvestmentPlan {
  id: EntityId;
  memberId: EntityId;
  startMonth: YearMonth;
  targetMonth: YearMonth;
  nisa: NisaPlan;
  ideco: IdecoPlan;
  activeScenarioId: EntityId;
}
```

```ts
interface NisaPlan {
  currentBalanceYen: Yen;
  currentBookValueYen: Yen;
  usedLimitYen: Yen;
  usedGrowthLimitYen: Yen;
  monthlyTsumitateYen: Yen;
  monthlyGrowthYen: Yen;
  additionalPurchases: ScheduledContribution[];
}
```

```ts
interface IdecoPlan {
  participantCategory: string;
  employerPensionType?: string;
  employerDcContributionYen?: Yen;
  otherPensionEquivalentYen?: Yen;
  monthlyContributionYen: Yen;
  currentBalanceYen: Yen;
  currentContributionTotalYen: Yen;
  monthlyFeeYen: Yen;
  receiptStartAge?: number;
}
```

制度区分はUI文言ではなくrule packageが認識できる安定キーで保存する。

## 8. 連携

```ts
type ValueSource =
  | { type: 'manual' }
  | {
      type: 'linked';
      sourceType:
        | 'take-home-result'
        | 'nisa-contribution'
        | 'ideco-contribution';
      sourceId: EntityId;
      field: string;
    };
```

```ts
interface LinkDefinition {
  id: EntityId;
  targetType: string;
  targetId: EntityId;
  sourceType: string;
  sourceId: EntityId;
  field: string;
  active: boolean;
}
```

同一`targetType + targetId`にactive linkは1件まで。同一の資産形成`sourceType + sourceId`から導出するactive contributionも1件まで。

## 9. 制度ルール

```ts
interface RuleMetadata {
  id: string;
  domain: RuleDomain;
  jurisdiction: 'JP';
  effectiveFrom: ISODate;
  effectiveTo: ISODate | null;
  status: 'current' | 'scheduled' | 'retired';
  publishedAt?: ISODate;
  verifiedAt: ISODate;
  verifiedBy: string;
  sourceTitle: string;
  sourceUrl: string;
  sourcePublisher: string;
  sourceRetrievedAt: ISODate;
  notes?: string;
}
```

Rule本体はmetadataと値を分離しない。同じversioned moduleからexportする。

## 10. バックアップ

```ts
interface BackupMetadata {
  lastSuccessfulSaveAt?: string;
  lastExportedAt?: string;
  reminderIntervalDays: number;
  reminderDismissedUntil?: ISODate;
}
```

`lastExportedAt`はダウンロード開始ではなく、JSON生成とブラウザへの引渡しが成功した時点で更新する。

`reminderDismissedUntil`は期限付き表示抑制だけを表し、`lastExportedAt`を更新しない。backup metadataは金融計算へ影響せず、warningは注入可能なreference dateから導出する。

## 11. 不変条件

- entity IDは一度発行したら名称変更で変えない。
- 参照先の存在しないactive linkを保存しない。
- `self`は1件だけ。
- active partnerは最大1件。
- Yen入力は0以上の安全な整数。
- `cycleValue`と`occurrencesPerCycle`は1以上の整数。
- BasisPointsは0から10000。
- custom shareには割合が必須。
- shared費の本人額と相手額の合計は全体額と一致する。
- 同じsourceの資産形成拠出を重複保存しない。
- rule期間の重複を許可しない。
- schema migration失敗時に元データを変更しない。
- migrationはdeterministicかつidempotentで、legacy/current storage bytesをcommit前に変更しない。
- corrupt currentをlegacyでsilent fallback/overwriteしない。
- importはschema・全invariant検証とユーザー確認後だけAppState全体をatomic replacementする。
- legacy表示名のCR/LFをDOM正規化だけでpersisted valueへ書き戻さない。
- ライフプランの基準日はnullまたは実在するISO日付、開始年はnullまたは1..9999、投影終了年は9999以下とする。
- ライフイベントIDは一意かつ更新で不変とし、存在しない更新・有効切替・削除を拒否する。
- ライフプラン設定の4項目は一括検証し、不正時にState publishまたはstorage writeを行わない。
- 年次投資観測点、拠出整合性、金融資産合計をAppStateへ追加せず、schemaVersion 10でもruntime derivedのまま維持する。

## 本人専用Webの同期（TASK-110）

本人専用Webの app_state は単一行。schemaVersion 10 の AppState 全体をUTF-8のpayloadにし、revisionは初回1、以後保存・復元ごとに1増やす。savedAtはサーバーUTC。条件付き更新とトリガーで直前の確定版を app_state_history に退避し現行を除く30世代を同時に残す。月末訂正履歴はpayload内で別に保持する。競合・再取込・対象世代消失は409で無変更。D1行の付随列等に1,000バイトを確保し、業務JSONの上限は1,999,000バイト。超過時は413で保存を拒否する。通常JSONの上限は従来どおり。

収支計画を持たない給与・手取り・家計の保存では、`X-Pfp-Operation-Id` と `If-Match` が同じ操作を特定する。Worker は操作 ID を内部の保存日時末尾に記録し、業務 JSON と同じ条件付き更新で確定する。GET は UTC の保存日時と、その行の操作 ID・revision を返す。取込・復元は新しい保存日時を生成するため、復元元の操作 ID を引き継がない。既存の収支計画付きの保存は `cashflow.operation` を引き続き使う。

`cashflow.link` は収支表の対象人物、基準残高、承認済みの上流参照と停止範囲を保持する。返済を連携するときは `planId` と `version` を一組で保存する。上流だけを採用するときは返済の組を省き、給与・生活費の計上予定の参照を保存する。参照の任意項目 `after` は、新規採用時に決まる対象範囲の始点で、指定日より後の行を計上する。既存の参照は既定の基準日に従う。確認済みの生活費の額だけが変わる場合は、新しい上流版が日程・費目を引き継ぎ、同じ確定保存で参照先を切り替える。

## 貯金シナリオ（TASK-111）

v10 の savingsScenarios は未設定または1要素。memberId、opening（auto または manual と date、yen）、warningYen、rules、overrides、singles を持つ。各 rule は固定 id と effectiveFrom（YYYY-MM）ごとに一意な revisions を持つ。有効時は schedule、停止時は isActive=false のみを効力月とともに保持する。overrides は ruleId と month の組ごとの独立した schedule。schedule は label、direction、day（1〜31）、amount（direct と yen または breakdown と label、yen の明細配列 items）。singles は id、label、direction、date、yen。日付は YYYY-MM-DD。direction は expense または income。

### 本人専用WebのNISA連携

schemaVersion 10の収支連携には任意のNISA計画履歴と連携参照を保持する。元計画は人物・案ID・入力版・基準日・運用前提・枠別の時価と簿価・当年使用と再利用待ち・安定ID付きの定例積立・追加・取り崩しを持つ。連携側は参照IDと版、開始残高の照合条件、旧収支行とNISAイベントの対応を保持する。修正時も連携中の入力版は計画側に残す。月末の名目純資産と試算結果は導出し、保存payloadへ記録しない。通常保存と明示全体復元は既存のrevision経路を共用する。
