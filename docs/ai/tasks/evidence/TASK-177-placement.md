# TASK-177｜判断項目の配置表（実装前固定）

許容する文言差分は、`tests/fixtures/task-175-take-home-help.snapshot.json` への追加・置換（手取り）と `tests/fixtures/task-177-payroll-help.json`（給与）で固定する。ここは対応の索引。`all`（計算の前提）の本文は変えない。

ヘルプIDは、手取り＝`take-home-help.ts` のカテゴリ、給与＝`payroll-view.ts` の項目ID（パネルは `<ID>-help`）。
出典略号：N=[日本年金機構 報酬・賞与の区分](https://www.nenkin.go.jp/oshirase/taisetu/2023/202306/061302.html)と別紙Q&A、G=[算定基礎届ガイド Q24](https://www.nenkin.go.jp/service/kounen/hokenryo/hoshu/20121017.files/santei.guide.book.pdf#page=39)、C=固定Mainの実装（制度判定ではなくアプリの対応範囲）。適用年度は計算ルールと同じ2026年。

|項目（画面の名前）|値・状態|選び方の根拠・資料|ヘルプID|出典|既存案内との差分|
|---|---|---|---|---|---|
|生年月日を登録／計算プランの生年月日|日付／空|本人確認書類。採用元はプロフィール優先|primary, source|C|資料と使う場面を追加|
|事業所都道府県|未選択／県|勤務先事業所の協会けんぽ支部|primary|C（支部の考え方は協会けんぽの加入単位）|支部の確かめ方を追加|
|賞与の社会保険区分|ordinary / included-in-monthly / unknown-or-mixed / 空|会社の決まり・支給実態・勤務先確認。回数や行数だけで決めない|primary, payroll-annual-bonus|N, G, C|1項目を4項目へ置換。給与連携1行と同月複数の停止を明記|
|前年4〜12月の累計と0円確認|額／0円確認／未確認|賞与明細（同月合算後に千円未満切捨て）|primary, socialInsurance|C, 標準賞与額の定義|追加|
|直接入力の賞与日・額、標準賞与額の自動計算に含める|日付・額・ON/OFF|賞与明細。OFFの支給があると自動算定停止|primary, source|C|追加|
|この給与連携を保存／保存して社保を手入力|暫定のまま／正式化|家計で使うかどうか|primary|C|追加|
|修復する組合せ|4択|明細・通知書・加入先|primary|C|追加|
|手入力値を無効化／有効化|有効／無効|使い続けるか|primary|C|追加|
|月額／年収入力を使用、課税給与、非課税通勤手当|月額／年額|給与明細、源泉徴収票|payroll|C|追加|
|単一勤務先・通年在籍／給与所得のみ|ON/OFF|その年の勤務と所得の実情。OFFは対象外で未計算|employment|C|追加|
|雇用保険事業区分|general / agriculture-forestry-fishery-sake / construction|勤務先の事業の種類、勤務先に確認|employment|C|追加|
|月ごとの雇用保険対象賃金|額／空|給与明細（通勤手当を含み賞与を除く）|employment|C|追加|
|社会保険計算方法|kyokai-auto / manual / unsupported-uncomputed|保険者名（資格確認書など）|socialInsurance|C|追加|
|標準報酬の入力方法と額|概算／直接|決定通知書、給与明細。空と0の既存説明は維持|socialInsurance|C|追加|
|手入力の保険料年額5件|額／空／0|給与・賞与明細の本人負担分|socialInsurance|C|既存の「すべて入力・0円も入力」は維持し資料を追加|
|その他法定控除年額|額／0|給与明細、勤務先に確認（確認先扱い）|socialInsurance|C|追加|
|住民税年額を入力する、年度、額、0円確認|ON/OFF・年度・額|決定通知書。空欄／0の既存説明は維持|residentTax|C|通知書の年度と年税額を追加|
|iDeCo控除の入力方法、掛金、連携計画|manual / linked|払込証明書、iDeCo計画|deductions|C|追加|
|その他所得控除年額|額／0|年末調整・確定申告の控除額。該当に迷うものは税務署など|deductions|C|追加|
|給与情報の入力元、居住都道府県、家計連携、無効化・削除|各操作|使う金額・使い道|source|C|追加|
|基本給／手当／残業時間|数値|給与明細、勤怠記録、勤務先の規定|payroll-base, -allowance, -overtime|C|項目ヘルプを更新|
|所定労働時間／時間外倍率|数値（初期値は仮）|雇用契約書・就業規則・給与規程|payroll-scheduled, -rate|C|同上|
|賞与（年）|年額|賞与明細。1行化と置換確認、区分、連携1行の停止|payroll-annual-bonus|N, C|同上|
|車で通勤|ON/OFF/旧月額|通勤の実態|payroll-car-commute（同期版だけ新設。読み上げ名は「車通勤の説明」）|C|新設。単体HTMLは増設しない|
|出勤日数／通勤手当（日）／燃料単価／往復距離／燃費|数値／空|勤務実績、規定、レシート、地図、車の表示|payroll-workdays, -daily-commuting-allowance, -gasoline-price, -distance, -efficiency|C|項目ヘルプを更新（使う範囲を明記）|

判断が不要で対象外にする項目：対象年（保存済みで変更不可）、結果表示と内訳（入力ではない）、賞与明細（既存データ）の一覧（読み取りのみ）、有効化ボタン（無効な給与計画を戻す単一操作）、各削除ボタンの確認そのもの（既存の確認操作が正本）。

根拠の限界：ガイドQ24の本文は設計の独立レビューで照合済みで、実装時の機械的な本文抽出はできなかった。別紙Q&A（令和5年6月）は実装時に原文を読んだ。個別の制度判定はアプリもこの案内も行わない。
