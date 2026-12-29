# 計算仕様 v0.3

## 0. 給与計算と資金連携

給与の残業代は円・整数分・basis pointsを使い、次の有理数をBigIntでround-half-upする。

```text
overtimeMonthlyYen = round-half-up(
  baseMonthlyYen * averageMonthlyOvertimeMinutes * overtimeRateBasisPoints
  / scheduledMonthlyMinutes / 10000
)
monthlyTaxableSalaryYen = baseMonthlyYen + taxableAllowanceMonthlyYen + overtimeMonthlyYen
effectiveMonthlyNonTaxableCommutingYen =
  legacy-monthly: persisted monthlyNonTaxableCommutingYen
  car-daily: round-half-up(averageWorkdaysPerMonthTenths * dailyYen / 10)
  none: 0
monthlyGrossYen = monthlyTaxableSalaryYen + effectiveMonthlyNonTaxableCommutingYen
annualTaxableSalaryYen = monthlyTaxableSalaryYen * 12 + sum(bonuses)
annualGrossYen = annualTaxableSalaryYen + effectiveMonthlyNonTaxableCommutingYen * 12
```

`car-daily`の乗算・half-upはBigIntだけで行い、0.5円境界を上へ丸める。`monthlyNonTaxableCommutingYen`は`legacy-monthly`以外では保存互換bytesに限り、derived値を書き戻さない。入力日額は現行モデルで非課税通勤手当として扱う値であり、法定の距離別非課税限度額・課税超過分はTASK-018で自動判定しない。

通勤燃料試算は法定給与計算とは別の表示用authorityとする。出勤日数`W`、往復距離`D`、燃費`E`は0.1単位整数、単価`P`は円単位整数で保存し、4値が揃い`E > 0`の場合だけBigIntで計算する。

```text
estimatedGasolineYen = round-half-up(D * W * P / (10 * E))
monthlyIncomeYen = monthlyGrossYen
commutingBalanceYen = effectiveMonthlyNonTaxableCommutingYen - estimatedGasolineYen
practicalMonthlyIncomeYen = monthlyIncomeYen - estimatedGasolineYen
practicalAnnualIncomeYen = practicalMonthlyIncomeYen * 12 + sum(bonuses)
```

途中丸めを行わず、最終月額だけを1円へhalf-upし、同じ丸め済み値を通勤収支・実質月収・年収へ再利用する。`car-daily`の燃料未入力はガソリン関連のpractical resultだけを未計算とし、法定給与と給与→手取りは日額通勤手当から計算を継続する。`none`は燃料入力の完全性に関係なく、通勤手当・ガソリン・通勤収支をexact 0、実質月収を月収と同額にする。燃料入力と試算結果は`calculatePayroll()`、給与→手取りcompensation、税、社会保険、雇用保険、bindingを変更しない。

給与連携時は既存手取りplanをcloneし、月次課税給与、月次非課税通勤、年次集計、給与賞与だけを一時的に適用する。`annualOtherTaxableSalaryYen`は0、雇用保険賃金overrideはnullとし、賞与を月次給与へ混ぜない。直接modeの入力・結果は変更しない。

協会けんぽ自動計算で正額の賞与入力がある場合は、利用者が勤務先で現在の支給の扱いを確認し、対象人物・年・勤務先前提・賞与入力・給与連携元に対応する区分を明示したときだけ概算できる。支給行数・入力フラグから制度上の回数や対象外支給を推定しない。標準報酬月額への組入れあり、未確認や混在、支給日が不明、同月に対象賞与が複数、または給与連携で実支給と確認していない1件（年額1行を含む）は未計算とし、社会保険料の年額手入力を案内する。別の月に支給された確認済み通常賞与は、4行以上でも既存の端数処理・上限で算出する。確認は入力や連携の変更で失効し、旧保存から推定しない。賞与入力も組入れ等の申告もない場合と、明示手入力は従来の経路を維持する。

給与連携の正額賞与が1件だけで通常賞与の区分なら、同期版では①その明細の実際の支給日と金額、②対象年の社保対象の賞与がその1件だけであること、の両方を利用者が明示確認し保存した場合に限り、直接入力の確認済み1件と同じ計算をする（TASK-191）。1〜3月の支給では前年4〜12月の標準賞与累計の確認も別に必要。確認は対象年の間だけ有効で、賞与・給与・勤務先前提・連携元・区分・累計額の変更、復元、取込で失効し、値を戻しても復活しない。

給与年額から移した支給内訳不明の賞与は、給与連携の解除後も区分の選択だけでは自動計算しない。出所の情報がない旧保存の単一賞与も同様。保存済みの額面と社会保険料の手入力値は残し、自動計算には実際の支給日・金額を詳細計算設定で入力し、勤務先で確認した区分を選び直す。賞与0行でも、組入れあり／未確認等の申告後に勤務先前提が変わった場合は、変更後の確認があるまで未計算とする。

TASK-215 の当年・本人向け計画連携では、通常賞与とみなせる有効な給与年額1行で実際の支給時期が未確認の場合、対象年6月の通常賞与1回として概算する。給与の年額と標準賞与への算入は各1回とし、仮定は計算時に限る。実支給が確認済みの月、適用区分、1〜3月支給時の前年累計の確認、実日を使う計上予定は従来の条件に従う。

給与のgross-pay計算は複数年で利用できる。手取り計算・給与連携のsupported-year authorityは現在2026年だけを定義し、非対応年の給与結果はgross-pay-onlyとして扱う。非対応年のactive bindingはvalidationで拒否し、税・社会保険額を0や別年ruleで補完しない。2027年以降のruleを暗黙に継続適用しない。

家計auto policyは基準日の年と人物が一致する唯一のactive計算手取りだけを採用する。投資資金contextは人物別の家計残額から、同月のNISA拠出とiDeCo掛金（口座管理費を除く）を減算する。未確定値は0へ変換せず、超過時もplanを減額しない。

## 1. 共通

- 入力金額は円単位整数
- 計算途中の小数はDomain内部だけで保持
- 制度ごとの法定端数処理をrule側で明示
- UI表示だけの丸めで永続値を変更しない
- 同じ入力・同じrule IDでは決定的な結果を返す

## 2. 費用平準化

```text
A = 1回あたりの出費
C = 周期値
N = 周期内回数
Y = 年間換算額
```

平均年を365.2425日とする。

```text
日:   年間周期数 = 365.2425 / C
週:   年間周期数 = 365.2425 / 7 / C
月:   年間周期数 = 12 / C
年:   年間周期数 = 1 / C

Y = A × N × 年間周期数
日換算 = Y / 365.2425
週換算 = Y / (365.2425 / 7)
月換算 = Y / 12
年換算 = Y
```

表示は四捨五入した円。合計は各費目の未丸め換算値を加算してから表示時に丸める。

基準例:

- 4,500円、2か月に1回 -> 月2,250円
- 120,000円、3年に1回 -> 月約3,333円
- 500円、1週間に3回 -> 月約6,522円

## 3. 負担割合

実効割合:

```text
費目custom
else カテゴリcustom
else 世帯global
```

```text
本人暫定額 = round(total × selfBasisPoints / 10000)
相手額 = total - 本人暫定額
```

これにより2名の合計を必ずtotalへ一致させる。個人費は対象人物100%、他方0%。資産形成拠出は名義人100%。

## 4. 手取り

### 社会保険のモードと修復

計算プランの社会保険計算方法と標準報酬の入力方法は、協会けんぽ自動計算なら標準報酬月額の直接入力または報酬月額からの概算、年額手入力なら手入力合計、未計算なら未計算の4組だけを認める。入力項目の不足とモードの不一致は別の状態。移行済み手入力プラン（legacy-manual）は対象外。

新規・編集・外部JSON取込では不整合を拒否して保存を変更しない。保存済みの既知の組合せだけが不整合の場合は値を保全し、そのプランの手取り・月額・連携の結果を未計算とする。手取り画面で明示修復するまでは、復元できない標準JSONを書き出さない。旧保存のみの場合は明示修復または確認済みバックアップからの復旧まで現行領域へ自動保存しない。

当年・本人の給与を初めて表示するときから、雇用・加入の未確認項目は単一勤務先・通年在籍・給与所得のみ、協会けんぽ・厚生年金・雇用保険の対象と仮定する。確認の切替で計算額は変わらず、仮定は詳細設定またはヘルプに表示する。年額手入力では健康保険、介護保険、支援金、厚生年金、雇用保険の null だけを既存料率と端数処理で補い、明示0を含む入力済み金額とその他法定控除を保つ。生年月日がない場合、介護保険料の空欄は非該当とする。明確な対象外や既存の賞与確認条件で計算が止まる場合は、理由を家計簿・貯金表・ホームへ共通で渡す。

概念式:

```text
法定控除後手取り
= 課税・非課税区分を反映した額面収入
- 所得税等
- 住民税
- 健康保険料
- 介護保険料
- 厚生年金保険料
- 雇用保険料
- その他明示した法定控除
```

実装は制度ruleの順序、課税標準、控除、上限、端数処理を使用する。単一の固定率計算へ簡略化しない。

住民税の通常の計算では、前年情報や税額がない場合に前年と今年の所得が同じとは仮定しない。手入力の対象年度の税額（明示確認した0円を含む）を優先し、対応しない計算経路では未計算とする。

例外として、TASK-019 の当年・本人向けキャッシュフロー概算では、当年の手入力税額がない場合に現行の給与・社会保険・iDeCo等を用いる警告付き簡易仮定を読み取り専用で自動適用できる。既存の当年手取り画面と、同じ当年本人の計算結果を使う既存の概要表示・家計の収入連携に限る。別年度の手入力は保全し当年に使わない。`complete` は概算が計算できた意味で、税額が確定した意味ではない。概算に使った仮定と注意を明示し、元のプラン・手入力・実績へ保存しない。iDeCo画面の住民税軽減額の概算は別で、§5 と TASK-067 の明示選択の扱いを維持する。

## 5. iDeCo税負担軽減額

掛金に固定税率を掛けない。

```text
軽減額
= iDeCo控除なしで計算した税額
- iDeCo控除ありで計算した税額
```

所得税・住民税を別々に算出し、合計を表示する。

```text
iDeCo拠出後手残り
= iDeCo控除を反映した法定控除後手取り
- 生活費
- iDeCo掛金
- NISA拠出
```

控除効果を収入へ加算したうえで掛金を再度控除する等の二重反映を禁止する。

## 6. 3段階手残り

```text
takeHomeYen
= grossYen - statutoryDeductionsYen

afterLivingYen
= takeHomeYen - allocatedLivingExpensesYen

afterInvestmentYen
= afterLivingYen
- nisaContributionYen
- idecoContributionYen
```

世帯全体と人物別の両方を計算する。

## 7. NISA上限

年間枠、枠種別、保有限度等をruleから受け取る。計算コードへ特定年度の数値を直書きしない。

```text
annualRemaining
= rule.annualLimit - currentYearContributions

lifetimeRemaining
= rule.lifetimeLimit - usedLimit
```

超過時は入力を失わず、計画をinvalidとして超過額を表示する。MVPでは売却枠再利用を計算しない。

## 8. iDeCo上限

対象年月、加入区分、企業年金等の条件をruleへ渡し、上限を一意に解決する。

```text
allowedContribution
= resolveIdecoLimit(rule, participantContext)
```

条件不足時は0円と推測せず`incomplete`を返す。施行日前後の境界日テストを必須とする。

## 9. 将来資産

月次シミュレーションを正本とする。

```text
monthlyReturn = (1 + annualReturn)^(1/12) - 1
monthlyFee = (1 + annualFee)^(1/12) - 1
netMonthlyFactor = (1 + monthlyReturn) / (1 + monthlyFee)
```

各月について、月初拠出または月末拠出の設定順に残高へ反映する。一括の閉形式より、制度上限・臨時拠出・手数料に対応できる反復計算を優先する。

```text
realValue
= nominalValue / (1 + annualInflation)^years
```

利回り、費用率、インフレ率は仮定として結果に併記する。負の利回りを許容し、残高が0円を下回らないようにする。

NISA・iDeCoの暦年末観測値は、既存public結果と同一の月次評価経路から取得する。各月の未丸め残高を次月へ渡し、表示用の丸めsnapshotをaccumulatorへ戻さない。iDeCoのTASK-015評価基準は保存済みライフプラン`baseReferenceDate`とその税年に固定し、`YYYY-12`は残高観測点だけを選ぶ。

投影年`Y`のauthoritativeな金融資産合計は次とする。

```text
totalFinancialAssetsYen
= closingLiquidAssetsYen
+ nisaBalanceAtY12Yen
+ idecoBalanceAtY12Yen
```

現預金はTASK-014結果をそのまま使い、投資拠出を再度減算せず、残高へ元本を追加しない。保存基準日の人物別・domain別月額拠出と、投影開始年1月から`Y-12`までの実計画拠出を毎月比較する。NISAは定期拠出と当月追加購入、iDeCoは対応済み固定月額期間を使い、iDeCo固定月額費用を外部拠出比較へ含めない。最初の不一致を含む行以降、active投資の非complete、負の現預金または安全整数加算失敗では合計をnullとする。

## 10. 課税口座比較

実装する場合はruleで税率と対象年月を管理し、「最終時点に一括売却」等の比較前提を明示する。損益通算、配当、売却順序を扱わない簡易比較であることを表示する。

## 11. 必須テスト

- 平準化の基準例
- 端数を含む負担割合の合計一致
- 本人費・相手費・共同費の分離
- 連携値更新後の再計算
- 資産形成拠出の二重計上拒否
- iDeCo控除あり・なしの差額
- rule有効期間の開始日・終了日
- rule欠落・重複
- NISA/iDeCo上限直前・一致・1円超過
- 0%、負利回り、長期積立
- NISA・iDeCoの月次観測点と既存public終点・診断の一致
- 年末12月の厳密sampling、開始後・目標前の非数値状態、追加購入月の拠出整合性
- 固定ライフプラン基準日と行末日でiDeCo税診断が変わる回帰case
- 拠出不一致の後続年伝播、iDeCo口座内費用の比較除外、負の現預金、安全整数overflow
- import失敗時のState不変

## 貯金シミュレーション（TASK-111）

基準日より後の収支を月ごとに生成し、日付、支出優先、ルール優先、IDの順に並べる。指定日と暦月末日の小さい方を繰返し日とする。確定月別の指定がなければ当月までで最新の改定を採用し、停止中の行は生成しない。金額は直接額または内訳合計の一方。残高は前行残高（先頭は開始残高または前月末）に収入を加え支出を引く。月初からの厳密な減少でのみ最低額と日付を更新し、月内最低額が警告値より小さいときだけ警告する。取引なしの月は月初額が最低額かつ月末額となる。

## 本人専用WebのNISA連携（TASK-155）

月初相当の買付を足してから既存NISA月次係数をかけ、月末売却、月末相当の買付の順に評価する。現金のJST日付は各予定の支払日とする。旧月単位入力の試算日は月初1日または月末。未丸めの時価を翌月へ渡し、合計評価の円丸めと枠別表示を整合させる。売却可能額は円未満切捨て。月末の表示では予定済みの売却後、月末買付前の残りを示し、各売却行にはその売却直前の上限を示す。正の売却可能額を全額指定したときは当該枠の全売却とし、円未満の時価と全簿価を残存額から除く。部分売却の減少簿価は未丸め時価を分母として按分し、円未満切捨てとする。

当年の買付使用額、保有簿価、売却後の再利用待ち簿価は別に数える。非課税保有限度額のうち売却した簿価分を翌年最初の買付より前に解放する。年間枠は増やさない。同一人物・入力版・案の名目月末純資産は月末現金＋NISA名目評価−月末元本・未払利息。必要な結果が揃わなければ未算出とする。[金融庁 NISAのよくある質問](https://www.fsa.go.jp/policy/nisa2/question/)
