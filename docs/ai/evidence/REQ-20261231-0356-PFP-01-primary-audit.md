# REQ-20261231-0356-PFP-01 — 現行実測・一次監査証跡
## 固定条件
2026-12-31 JST、Main 2557193f20e824dc1519ab30a2315b193276e0b4 の取得済み隔離コピー。npm ci --offline 149 packages、node tools/build-web.mjs --sync / --synthetic 正常完了。Edge/Chromium headless PC1440×844、390×844 touch emulation（iPhone Safari実機ではない）。合成のみ（TASK215合成履歴に費目を追加）。loopback APIのみ、外部URL遮断、write API拒否・書込要求0。現行検証businessStateに実際に渡し、actual/nullは missing actual amount で拒否、provisional/nullで通過。最初の撮影待ち2秒timeoutは計測を先行させ再試行、2回目測定で8画面を網羅。ヘルプ被りの未開封項目は別測定で blur/close を挟み全44件 opened。製品コード、本番、利用者保存データに変更なし。
- 測定の生ログ: `REQ-20261231-0356-PFP-01-browser-raw.json.gz`（gzip展開後JSON。全要素のラベル、座標、hit、実クリック後focused、focus-visible、outline/boxShadow/borderColor、frame値、help矩形と全交差、合成budget、write trace）。
- 再現コード: `REQ-20261231-0356-PFP-01-browser-harness.mjs` を隔離コピー tools/ に置き、sync/synthetic build後 Node実行。公開データを扱わない。テストハーネスでのclickイベント抑制は、破壊的なクリック処理を起動せずネイティブfocusを測る目的。helpは抑制解除し実操作。details展開は試験設定、未操作時の不変性は別途実装受入。画面測定は実ブラウザーのCSS計算値、スクショだけから推定していない。
## 全画面 表示状態・focus
|幅|画面|実クリック/tap対象|focus取得|非入力pointer ring（outline/shadow）|help開封|numeric-frame観測|
|---|---|---:|---:|---:|---:|---:|
|1440|ホーム|16|16|0|0/0|0|
|1440|給与計算|54|46|14|14/14|6|
|1440|手取り計算|41|41|0|6/6|8|
|1440|家計簿|267|243|0|1/1|35|
|1440|NISA|13|13|0|0/0|4|
|1440|返済|10|10|0|0/0|0|
|1440|貯金表|73|73|0|0/0|16|
|1440|端末設定|15|15|0|1/1|0|
|390|ホーム|14|14|0|0/0|0|
|390|給与計算|52|44|14|14/14|6|
|390|手取り計算|39|39|0|6/6|8|
|390|家計簿|265|241|0|1/1|35|
|390|NISA|11|11|0|0/0|4|
|390|返済|8|8|0|0/0|0|
|390|貯金表|71|71|0|0/0|16|
|390|端末設定|13|13|0|1/1|0|
合計 962 対象、898 focus取得、64 steppersはhit=対象だがfocusを取得しない（pointerでfocus抑制の existing behavior、rawに全件記録）。非入力ringは給与の14件×2幅=28件。他の画面の測定対象で新規pointer ringの観測なし。給与のpointer ringは2px solid rgb(143,178,168)、before outline none。? 通常11件は実hitbox44×44、結果ラベル3件はPC約303×44・390幅112×44に四角outline。これはhitboxと円の見た目のずれ・hover/focus同居CSSの実態であり、44pxアクセシブル操作面を削らない。PCとタップ双方で同指標。focusに入らないsteppersは「リングなしのclick動作を確認」ではなく別分類。
### 1440 給与計算 pointer ring対象
- 月収の詳細: 2px solid rgb(143, 178, 168) / 303.328125×44 px
- 実質月収の詳細: 2px solid rgb(143, 178, 168) / 303.328125×44 px
- 年収の詳細: 2px solid rgb(143, 178, 168) / 303.34375×44 px
- 基本給（月）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 手当（月）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 残業（月平均）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 賞与（年）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 車通勤の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 通勤手当（日）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- ガソリン単価（1L）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 往復距離（日）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 燃費の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 所定労働時間（月）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 時間外倍率の説明: 2px solid rgb(143, 178, 168) / 44×44 px
### 390 給与計算 pointer ring対象
- 月収の詳細: 2px solid rgb(143, 178, 168) / 112×44 px
- 実質月収の詳細: 2px solid rgb(143, 178, 168) / 112×44 px
- 年収の詳細: 2px solid rgb(143, 178, 168) / 112×44 px
- 基本給（月）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 手当（月）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 残業（月平均）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 賞与（年）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 車通勤の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 通勤手当（日）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- ガソリン単価（1L）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 往復距離（日）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 燃費の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 所定労働時間（月）の説明: 2px solid rgb(143, 178, 168) / 44×44 px
- 時間外倍率の説明: 2px solid rgb(143, 178, 168) / 44×44 px
## help全44件の生測定抜粋（交差対象の入力、px、button/stepper交差の全件はraw）
### 1440 給与計算
- 月収の詳細: opened、通常help、入力交差2 payroll-overtime 278.2×42.0 / payroll-car-commute 44.0×35.8
- 実質月収の詳細: opened、通常help、入力交差4 payroll-base 51.2×42.0 / payroll-allowance 195.2×42.0 / payroll-overtime 39.2×42.0 / payroll-annual-bonus 195.2×42.0
- 年収の詳細: opened、通常help、入力交差1 payroll-allowance 251.2×42.0
- 基本給（月）の説明: opened、通常help、入力交差1 payroll-base 290.2×42.0
- 手当（月）の説明: opened、通常help、入力交差1 payroll-allowance 290.2×42.0
- 残業（月平均）の説明: opened、通常help、入力交差1 payroll-overtime 278.2×42.0
- 賞与（年）の説明: opened、通常help、入力交差3 payroll-annual-bonus 290.2×42.0 / payroll-daily-commuting-allowance 287.8×42.0 / payroll-distance 283.5×11.7
- 車通勤の説明: opened、通常help、入力交差1 payroll-gasoline-price 294.2×25.4
- 通勤手当（日）の説明: opened、通常help、入力交差2 payroll-daily-commuting-allowance 287.8×42.0 / payroll-distance 283.5×4.8
- ガソリン単価（1L）の説明: opened、通常help、入力交差2 payroll-gasoline-price 276.9×42.0 / payroll-efficiency 276.9×4.8
- 往復距離（日）の説明: opened、通常help、入力交差1 payroll-distance 283.5×42.0
- 燃費の説明: opened、通常help、入力交差1 payroll-efficiency 297.2×42.0
- 所定労働時間（月）の説明: opened、通常help、入力交差1 payroll-scheduled 275.8×42.0
- 時間外倍率の説明: opened、通常help、入力交差1 payroll-rate 299.8×42.0
### 1440 手取り計算
- 計算条件と適用ルールの説明: opened、意図的dialog（背面との矩形交差、通常tooltip不具合から区別）、入力交差2 選択してください通常の社会保険対象の賞与標準報酬月額に入る賞与等がある未確認・混在・年度途中で扱いが異なる 544.0×41.0 / (無名input) 13.0×13.0
- 雇用の説明: opened、意図的dialog（背面との矩形交差、通常tooltip不具合から区別）、入力交差3 選択してください通常の社会保険対象の賞与標準報酬月額に入る賞与等がある未確認・混在・年度途中で扱いが異なる 544.0×41.0 / (無名input) 13.0×13.0 / 社会保険計算方法 544.0×41.0
- 社会保険の説明: opened、意図的dialog（背面との矩形交差、通常tooltip不具合から区別）、入力交差7 選択してください通常の社会保険対象の賞与標準報酬月額に入る賞与等がある未確認・混在・年度途中で扱いが異なる 544.0×41.0 / (無名input) 13.0×13.0 / 社会保険計算方法 544.0×41.0 / take-home-annualHealthInsuranceYen-%5B%22synthetic-plan%22%2C2026%2C%2 319.4×42.0 / take-home-annualCareInsuranceYen-%5B%22synthetic-plan%22%2C2026%2C%22% 159.4×42.0 / take-home-annualAdditionalInsuranceYen-%5B%22synthetic-plan%22%2C2026% 319.4×41.9 / take-home-annualPensionYen-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 159.4×41.9
- 住民税の説明: opened、意図的dialog（背面との矩形交差、通常tooltip不具合から区別）、入力交差7 take-home-annualHealthInsuranceYen-%5B%22synthetic-plan%22%2C2026%2C%2 319.4×42.0 / take-home-annualCareInsuranceYen-%5B%22synthetic-plan%22%2C2026%2C%22% 159.4×42.0 / take-home-annualAdditionalInsuranceYen-%5B%22synthetic-plan%22%2C2026% 319.4×42.0 / take-home-annualPensionYen-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 159.4×42.0 / take-home-annualEmploymentInsuranceYen-%5B%22synthetic-plan%22%2C2026% 319.4×42.0 / take-home-other-statutory-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 159.4×42.0 / take-home-resident-synthetic-plan 13.0×13.0
- 控除の説明: opened、意図的dialog（背面との矩形交差、通常tooltip不具合から区別）、入力交差8 take-home-annualAdditionalInsuranceYen-%5B%22synthetic-plan%22%2C2026% 319.4×42.0 / take-home-annualPensionYen-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 159.4×42.0 / take-home-annualEmploymentInsuranceYen-%5B%22synthetic-plan%22%2C2026% 319.4×42.0 / take-home-other-statutory-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 159.4×42.0 / take-home-resident-synthetic-plan 13.0×13.0 / 手入力iDeCo計画から連携 544.0×41.0 / take-home-ideco-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 223.4×42.0 / take-home-other-income-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 159.4×42.0
- 入力源・基本前提の説明: opened、意図的dialog（背面との矩形交差、通常tooltip不具合から区別）、入力交差5 take-home-resident-synthetic-plan 13.0×13.0 / 手入力iDeCo計画から連携 544.0×41.0 / take-home-ideco-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 223.4×42.0 / take-home-other-income-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 159.4×42.0 / 手取り画面で直接入力給与計算 2026年 544.0×41.0
### 1440 家計簿
- 月割りの使い方: opened、通常help、入力交差0 
### 1440 端末設定
- オフライン閲覧の注意: opened、通常help、入力交差0 
### 390 給与計算
- 月収の詳細: opened、通常help、入力交差2 payroll-scheduled 92.8×34.4 / payroll-rate 116.8×34.4
- 実質月収の詳細: opened、通常help、入力交差3 payroll-gasoline-price 111.2×42.0 / payroll-distance 100.5×42.0 / payroll-efficiency 114.2×2.0
- 年収の詳細: opened、通常help、入力交差2 payroll-overtime 162.8×42.0 / payroll-annual-bonus 174.8×42.0
- 基本給（月）の説明: opened、通常help、入力交差1 payroll-overtime 162.8×33.8
- 手当（月）の説明: opened、通常help、入力交差1 payroll-overtime 162.8×42.0
- 残業（月平均）の説明: opened、通常help、入力交差1 payroll-overtime 162.8×42.0
- 賞与（年）の説明: opened、通常help、入力交差4 payroll-allowance 174.8×42.0 / payroll-overtime 162.8×42.0 / payroll-annual-bonus 174.8×42.0 / payroll-car-commute 44.0×2.9
- 車通勤の説明: opened、通常help、入力交差2 payroll-annual-bonus 174.8×17.4 / payroll-car-commute 44.0×44.0
- 通勤手当（日）の説明: opened、通常help、入力交差2 payroll-annual-bonus 174.8×17.4 / payroll-car-commute 44.0×44.0
- ガソリン単価（1L）の説明: opened、通常help、入力交差1 payroll-daily-commuting-allowance 104.8×12.2
- 往復距離（日）の説明: opened、通常help、入力交差0 
- 燃費の説明: opened、通常help、入力交差2 payroll-gasoline-price 111.2×1.7 / payroll-distance 100.5×1.7
- 所定労働時間（月）の説明: opened、通常help、入力交差0 
- 時間外倍率の説明: opened、通常help、入力交差0 
### 390 手取り計算
- 計算条件と適用ルールの説明: opened、意図的dialog（背面との矩形交差、通常tooltip不具合から区別）、入力交差3 選択してください通常の社会保険対象の賞与標準報酬月額に入る賞与等がある未確認・混在・年度途中で扱いが異なる 338.4×41.0 / (無名input) 13.0×13.0 / (無名input) 13.0×13.0
- 雇用の説明: opened、意図的dialog（背面との矩形交差、通常tooltip不具合から区別）、入力交差5 選択してください通常の社会保険対象の賞与標準報酬月額に入る賞与等がある未確認・混在・年度途中で扱いが異なる 338.4×41.0 / (無名input) 13.0×13.0 / (無名input) 13.0×13.0 / (無名input) 13.0×13.0 / 社会保険計算方法 338.4×41.0
- 社会保険の説明: opened、意図的dialog（背面との矩形交差、通常tooltip不具合から区別）、入力交差7 選択してください通常の社会保険対象の賞与標準報酬月額に入る賞与等がある未確認・混在・年度途中で扱いが異なる 338.4×41.0 / (無名input) 13.0×13.0 / (無名input) 13.0×13.0 / (無名input) 13.0×13.0 / 社会保険計算方法 338.4×41.0 / take-home-annualHealthInsuranceYen-%5B%22synthetic-plan%22%2C2026%2C%2 285.2×42.0 / take-home-annualCareInsuranceYen-%5B%22synthetic-plan%22%2C2026%2C%22% 285.2×30.9
- 住民税の説明: opened、意図的dialog（背面との矩形交差、通常tooltip不具合から区別）、入力交差7 take-home-annualAdditionalInsuranceYen-%5B%22synthetic-plan%22%2C2026% 285.2×42.0 / take-home-annualPensionYen-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 285.2×42.0 / take-home-annualEmploymentInsuranceYen-%5B%22synthetic-plan%22%2C2026% 285.2×42.0 / take-home-other-statutory-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 285.2×42.0 / take-home-resident-synthetic-plan 13.0×13.0 / take-home-resident-synthetic-plan 13.0×13.0 / 手入力iDeCo計画から連携 338.4×30.9
- 控除の説明: opened、意図的dialog（背面との矩形交差、通常tooltip不具合から区別）、入力交差8 take-home-annualPensionYen-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 285.2×42.0 / take-home-annualEmploymentInsuranceYen-%5B%22synthetic-plan%22%2C2026% 285.2×42.0 / take-home-other-statutory-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 285.2×42.0 / take-home-resident-synthetic-plan 13.0×13.0 / take-home-resident-synthetic-plan 13.0×13.0 / 手入力iDeCo計画から連携 338.4×41.0 / take-home-ideco-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 189.2×42.0 / take-home-other-income-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 189.2×42.0
- 入力源・基本前提の説明: opened、意図的dialog（背面との矩形交差、通常tooltip不具合から区別）、入力交差8 take-home-resident-synthetic-plan 13.0×13.0 / take-home-resident-synthetic-plan 13.0×13.0 / 手入力iDeCo計画から連携 338.4×41.0 / take-home-ideco-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 189.2×42.0 / take-home-other-income-%5B%22synthetic-plan%22%2C2026%2C%22%22%5D 189.2×42.0 / 手取り画面で直接入力給与計算 2026年 338.4×41.0 / (無名input) 338.4×43.2 / 選択してください北海道青森県岩手県宮城県秋田県山形県福島県茨城県栃木県群馬県埼玉県千葉県東京都神奈川県新潟県富山県石川県福井県山梨県長野県岐 338.4×0.6
### 390 家計簿
- 月割りの使い方: opened、通常help、入力交差0 
### 390 端末設定
- オフライン閲覧の注意: opened、通常help、入力交差0 
PC給与14/14で入力矩形交差、ステッパー13/14、いずれか14/14。390給与11/14は入力交差・ステッパー11/14、いずれか12/14（往復距離helpは入力交差0でも通勤手当±に各44×44px交差）。手取り6/幅は意図的モーダル、家計簿「月割りの使い方」、端末設定「オフライン閲覧の注意」は入力交差なし。ホーム、NISA・返済・貯金表はこの合成表示で?等候補なし。モーダル開閉/復帰の回帰は実装で必須。矩形交差は実際のDOM位置、クリック時点で記録。描画順・ステップ操作は実装受入のスクショ/操作で確認する。
## 合成保存構造: validator実通過
- cat-a: 住居, desc synthetic cat-a, order=0, active=true, share=custom/6000bps
- cat-b: 日常, desc synthetic cat-b, order=1, active=true, share=inherit
- cat-empty: 空カテゴリ, desc synthetic cat-empty, order=2, active=true, share=inherit
- cat-disabled: 無効カテゴリ, desc synthetic cat-disabled, order=3, active=false, share=inherit
- row-a→cat-a: 家賃, 90000, actual, cycle=1 month×1, active=true, share=inherit, memo=synthetic row-a
- row-b→cat-a: 光熱費, 12000, actual, cycle=1 month×1, active=true, share=custom/5000bps, memo=synthetic row-b
- row-c→cat-b: 食費, 40000, actual, cycle=1 month×1, active=true, share=inherit, memo=synthetic row-c
- row-d→cat-b: 保険, 120000, actual, cycle=12 month×1, active=true, share=inherit, memo=synthetic row-d
- row-e→cat-b: 未入力, null, provisional, cycle=1 month×1, active=true, share=inherit, memo=synthetic row-e
- row-f→cat-disabled: 非表示, 5000, actual, cycle=1 month×1, active=true, share=inherit, memo=synthetic row-f
- row-g→cat-b: 停止, 9000, actual, cycle=1 month×1, active=false, share=inherit, memo=synthetic row-g
表示の合成金額: 家賃90,000＋光熱費12,000＋食費40,000＋保険年120,000の月換算10,000=152,000円。無効カテゴリ5,000/無効費目9,000/未入力nullは入らない。Home/Sidebar実表示: 手取り239,922、生活費152,000、余り87,922。カテゴリshareは実値6000bps、item custom5000bpsの独立保存を確認ただしpartner inactiveの表示合計であり、partner有効の配賦再現は別途受入。実データの無断操作なし。実コードで旧category.idへの承認済scheduleリンク、item.idによる返済・同期参照を照合。表示マッピング選択時も上下明示順の永続化経路を裁定/設計し、古い設定の欠損を防ぐ。
## 測定の限界／次の証拠門
最初の8画面×2幅は合成1状態・保有details展開、追加調査で以下の6variant／28画面状態（保存済み旧/現行NISA、返済、初期・簡易・partner/archived家計簿、全画面Tab、390メニュー）を補完。実機Safari390、全4テーマ、実際の保存/再同期、全有効条件の網羅は製品受入側の必須。実測未確認状態を不具合なしと断定しない。写真撮影待ちが遅延しPC全画面の一括スクショは取得できていない（本設計は追加モック不要、実装完了時のR-48にPC+iPhone証跡を必須）。最終修正済み製品の受入は別工程。

- raw JSON 405661B, gzip 30231B, 展開後 SHA256 2b057af38572f564b3d783d210f0f4113bd60e0de49ceb45049cb3cd6b56dbbf。

## Sol Ultra一次監査（固定候補7493704a）および追加証拠
必須2／任意1。①追加状態の実測不足→以下の追加生ログ、②scope編集は既存Webでhidden→票でWeb非表示を保持しportableのみ従前編集維持に訂正。任意: frame前後比較のfield分離・hover→追加測定でframeBefore/frameAfter/hover個別記録、active独立は実装受入。最初のrawはframeBeforeのない点を隠さない。全28給与ring :focus-visible=false を独立集計。gzip CRC/405661B一致、書込0（一次監査実測）。
### 追加6variantの合成実ブラウザー測定
現行validator全6通過、保存済み旧NISA 1件・返済1件、現行cashflow NISA1件、初期budget0件、簡易budget7件、partner有効+archived 8件。追加のフォーカス実操作778、取得718、Tab1002移動（focus-visible 974）、390メニュー展開14場面×8入口=112タップ、ナビのpointer outline0、追加help4件開封。全書込0、追加エラー0。Tab移動でBODY等が混ざるため974/1002を全件の可視枠合格とは扱わない。rawは各要素・outline・hover・before/after・help・drawer・fixture記録。
|variant|幅|画面|対象|pointer測定/取得|outline|help|Tab/focus-visible|drawer open/tap/outline|
|---|---:|---|---:|---:|---:|---:|---:|---:|
|plans|1440|/nisa-plans|13|13/13|0|0/0|0/0|—/0/0|
|plans|390|/nisa-plans|11|11/11|0|0/0|0/0|1/8/0|
|plans|1440|/repayment-plans|29|29/29|0|0/0|0/0|—/0/0|
|plans|390|/repayment-plans|27|27/27|0|0/0|0/0|1/8/0|
|simple|1440|/budget|31|31/29|0|0/0|0/0|—/0/0|
|simple|390|/budget|29|29/27|0|0/0|0/0|1/8/0|
|initial|1440|/budget|42|42/38|0|1/1|0/0|—/0/0|
|initial|390|/budget|40|40/36|0|1/1|0/0|1/8/0|
|partner|1440|/budget|267|267/243|0|1/1|0/0|—/0/0|
|partner|390|/budget|265|265/241|0|1/1|0/0|1/8/0|
|keyboard|1440|/|16|0/0|0|0/0|18/17|—/0/0|
|keyboard|390|/|14|0/0|0|0/0|16/15|1/8/0|
|keyboard|1440|/payroll|54|0/0|0|0/0|56/55|—/0/0|
|keyboard|390|/payroll|52|0/0|0|0/0|54/53|1/8/0|
|keyboard|1440|/take-home|41|0/0|0|0/0|43/41|—/0/0|
|keyboard|390|/take-home|39|0/0|0|0/0|41/39|1/8/0|
|keyboard|1440|/budget|267|0/0|0|0/0|269/267|—/0/0|
|keyboard|390|/budget|265|0/0|0|0/0|267/265|1/8/0|
|keyboard|1440|/nisa-plans|13|0/0|0|0/0|15/14|—/0/0|
|keyboard|390|/nisa-plans|11|0/0|0|0/0|13/12|1/8/0|
|keyboard|1440|/repayment-plans|10|0/0|0|0/0|12/11|—/0/0|
|keyboard|390|/repayment-plans|8|0/0|0|0/0|10/9|1/8/0|
|keyboard|1440|/savings|73|0/0|0|0/0|79/74|—/0/0|
|keyboard|390|/savings|71|0/0|0|0/0|77/72|1/8/0|
|keyboard|1440|/device|15|0/0|0|0/0|17/16|—/0/0|
|keyboard|390|/device|13|0/0|0|0/0|15/14|1/8/0|
|modern-nisa|1440|/nisa-plans|13|13/13|0|0/0|0/0|—/0/0|
|modern-nisa|390|/nisa-plans|11|11/11|0|0/0|0/0|1/8/0|
旧NISA：積立10,000円／月、積立元本120,000円を実表示。現行NISA：元本459円・将来評価550円を実表示（合成値、計算正否の保証ではない）。返済：合成300円残高/150円月返済/2027-02-10完済予定、詳細設定・借入項目確認。簡易：120,000円／余り119,922円、初期：130,000円／余り109,922円、未編集初期は保存0。partner有効時：世帯生活費152,000円、本人生活費110,000円（90,000×60%＋12,000×50%＋40,000＋120,000÷12=110,000）、本人余り129,922円、相手手取り未計算のため世帯余り未計算。archived/停止/無効/未入力は加算されない。初期とpartner「月割りの使い方」4件開封。追加pointer outline0、既存steppers非focusは別記録。手取り計画ありの6 help/給与14 helpは初回rawで開封・交差実測済み。
追加raw: `REQ-20261231-0356-PFP-01-browser-extra.json.gz` (gzip 33051B、展開 531559B SHA256 6b025a51646d9a5411746cffc6caf17e849edd42b1dd4793c3bf8b4ab32f7cbf)。再現 code `...-browser-extra.mjs`, `...-browser-modern-nisa.mjs` を隔離コピー tools/ に置く。合成状態の保存を伴わず、旧・現行両方のvalidatorと表示を確認。製品書込0。本段階は設計前の現行診断であり、R-48の実装合格（4配色+iPhone Safari/実際の保存・復元・モック比較）は未実施。

## 一次再監査確定
Sol Ultra 読取専用・固定候補 `1e1902c2563012914447cd5e60a109dfe143b5ca`：必須0／任意0。追加gzip 33051→531559B CRC/サイズ一致、6 validator、28画面状態、pointer778/718 focus、Tab1002/974 focus-visible、drawer112/112 focus・outline0、help4/4、書込trace0を独立集計。scope修正およびframeBefore/After/hover分離確認。前回必須2・任意1全解消。Main親固定・7パスすべてdocs/ai、製品差分なし。DRAFT固定可、4裁定・独立設計レビュー・実装R-48は別ゲート。本確定追記は監査結果記録のみ。

## 2026-12-31 裁定反映（4件全A）
ユーザーの返信により、保存構造・カテゴリIDを維持した表示フラット化（物理移行なし）、通常?インライン展開、非保存13万円4行+空欄2行、390px 1項目2段（上段名称/詳細/削除・下段金額/周期/月負担、余白/区切り）を採用。既存min=0初期/min=1既存実値の境界は保持。同じMain `2557193f20e824dc1519ab30a2315b193276e0b4` を再取得し、DRAFT固定 `bbb5b597c0ee832acd7af08b12b7f6808e624171` のブランチ末尾も一致。`initial-projection.ts` 111–179、`budget-view.ts` 507–557、`local-first/types.ts` 46–56、`local-first-projection.ts` ui:{ }、`diff-api.ts` 94–98/451–453/661–672を照合。現行金融正本/カテゴリ・費目の構造は不変、非金融の行順メタデータは既存UIレイヤーの存在だけで永続化済と見なさず、互換保存経路と検証を明記。実ブラウザー生ログは前回同一Mainの実測が根拠（変更後製品は未実装なので未測定）。裁定反映の差分・受入条件を独立監査し、製品R48は実装時に実画面で比較する。

## 裁定反映版 一次監査指摘と対処
Sol Ultra `5dd300ddadeeeb52c1609ad06081c5610416df91`：必須1・任意0（旧データの仮初期ID 4/5衝突）。MainのmodelRows（initial-projection.ts 117–140）を取得本文から抽出・型注記のみ除いたJSで独立実行、合成既存category4/item4は旧版0行、allowlist単純拡張で0–3/5の5行（概算+130000円）が再出現することを確認。state.ts:612–618,1143–1198はIDの非空/一意を検証のみ。新規表示スロットと実際のIDを区別し、既存IDの衝突/旧版の未マーク状態を初期にしない。原子的に紐付く新仕様の由来印に限って追加categoryを初期扱いし、順序のLWWと分離。旧4ID外/archivedの現行抑制維持、衝突/別category/item/無印/欠損/保存失敗を負例受入に明記。安全な別保存経路を確保できない場合は設計返却。既存データ移行なし。成果物の製品差分なし。

## 裁定反映後の再監査・独立設計レビュー確定
- Sol Ultra再監査：固定候補 `eafc693806703c0e2f49da1318db82ec493668ff` 必須0／任意0。旧無印4/5の衝突、ID不一致・欠損・別通常費目・途中保存失敗の旧抑制、安定表示スロットと実保存IDの分離、検証済由来情報の原子的保存/同期保全・LWW分離・安全不可の設計返却を独立照合。初回の必須1は解消。
- GPT-6.2 Astra Medium独立設計レビュー：同一固定SHAを読取専用で照合、必須0／任意0、READY固定可。裁定4件、旧ID保全、初期13万円再投影防止、由来印、表示順の別境界、PC/390pxの証跡と実装後R-48を確認。今回の変更は確定ステータスと監査結果の追記のみ。
- Mainおよび製品コード変更なし。旧合成ブラウザー測定は変更前Mainの診断。実装は本人GO後に運航が発注し、実製品の保存/同期/復元・iPhone Safari/PC実画面比較、独立実装レビューは実装側の合格条件として残す。
