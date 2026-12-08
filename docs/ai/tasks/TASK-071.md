---
schema: 1
id: TASK-071
title: "賞与の社会保険区分を確認してから概算する"
kind: fix
status: DRAFT
mode: strict
risk: high
branch: work/TASK-071
touches_paths: ["src/domain/take-home-calculator.ts","src/domain/take-home-current-context.ts","src/domain/take-home-plan.ts","src/domain/state.ts","src/modules/take-home/take-home-view.ts","docs/product/CALCULATIONS.md","tests/*","Personal-Finance-Planner.html","docs/ai/tasks/TASK-071.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "運航が本人の実装GO・適用版・作業先を照合"
---

# TASK-071｜賞与の社会保険区分を確認してから概算する

基点 `3fcdeaef867e30e20588d57ab1650ef98e25399f`、共通最新読取 `540798c9a37a3f90b84d4185ff47b8e04d1cde0e`。 [全体裁定](../drafts/remaining-findings-20261209.md)。実装・起動・実データの読書きは未着手。合成試験を隔離領域で行い、`npm test`、`npm run lint`、`npm run build`、Project正規の `merge_check` と Windows Edge の `npm run test:portable` を同じ候補証拠に紐付ける。生成HTMLは正規ビルドから同期。実機はまずノートPCの許可済み隔離入口、登録済みならProject／DEV-05に従い自宅PCの対象工程も照合。設計担当は発注しない。独立検証・レビューは固定する着手経路に記録する。正規引継ぎで担当・方式の変更可。

**独立実装レビュー：要。** 社会保険・税額と連携表示へ波及する。Astra／Medium が同一候補の承認・算出分岐・旧データ互換・本人とリンクの組合せを見る。

- [日本年金機構：賞与の対象](https://www.nenkin.go.jp/service/kounen/hokenryo/hoshu/20141203.html)、[報酬・賞与の区分（根拠通知）](https://www.nenkin.go.jp/oshirase/topics/2018/20181023.html)、[7月2日以降の新設時の取扱い](https://www.nenkin.go.jp/oshirase/taisetu/2023/202306/061302.html)、[年4回の判断例](https://www.nenkin.go.jp/service/riyoushabetsu/nenkiniin/kenshu/7.files/2026miyagi05.pdf#page=23)。制度上は労働の対償で同じ性質のものごとに規程・支給実態と判定時点で確認する。預金への入金行数も、標準賞与の控除に含めるフラグの true 件数も、そのまま制度上の回数ではない。
- `socialInsuranceEligible` は既存の「この行を標準賞与額の自動計算に含める」入力フラグの意味だけに限定。false は非報酬の認定・回数除外の根拠ではない。給与・賞与の額面、雇用保険フラグ、合算・既存上限・端数の式は変えない。4行以上というだけで「すべて月例算入」と案内せず、trueが3以下でも制度上対象か不明なら無条件に通さない。
- アプリは規程・過去の支給パターン・同種のグループや改定時期を推定しない。協会けんぽ自動経路に限り、利用者が勤務先の扱いを確認し、「対象の通常賞与に該当（標準報酬月額に組み入れる報酬なし。対象外支給は混ぜない）」「標準報酬月額に入る賞与等あり」「未確認／混在・未対応」を対象人物・勤務先の前提・適用年・現在の賞与入力に結び付けて明示できるようにする。規程や明細のファイル収集は不要。賞与額・行・日付・フラグ・人物／年／勤務先前提・有効な給与連携元、計算方式の変更で前の確認を流用しない。未確認を既定とし、保存の有無にかかわらず旧データを true/false から自動で確認済みにしない。記録するなら後方互換な任意項目を使い、表示・計算だけで書かない。
- 確認済みで既存の通常賞与モデルに収まるときだけ計算。別性質の通常賞与が合計4行以上でも、実支給の月・額が分かり、同一月に対象賞与が複数ない場合に限って自動計算できる。同月複数の対象賞与や、給与側で年額1行に圧縮され実支給の内訳が不明な入力は、区分を確認済みでも未計算・手入力案内とする。行別の千円未満切捨てでは同月合算と結果が異なるためで、合算方式の実装は今回しない。[日本年金機構の記入例](https://www.nenkin.go.jp/shinsei/kounen/tekiyo/shoyo/20140821.files/0000018634IO4fCzsBO1.pdf#page=2)。組入れあり・混在や扱い不明なら自動は未計算として理由と既存手入力経路を案内する（法定の月例への組入れ額や移行月の自動算出は別）。少なくとも賞与正額が入力されたプランでこれを守る。賞与の記録も組入れ申告もない通常経路は現行の給与計算を維持し、未記録の賞与がないと認定したことにはしない。入力済みの組入れあり／不明の申告を賞与0行のために無視しない。手入力の実績値は保つ。
- 合成確認：同種4回扱い／別性質2回＋2回（別月なら既存式で可、同月対象が複数なら未計算。例：同月100,600円×2を行別の200,000円として通さない）／通常の月例通勤手当を賞与行に混ぜない／労働の対償でない慶弔金等を別扱い／false混在／日付・制度時点不明／年度途中の取扱い違い／賞与なし／確認済み2・3回の既存金額／給与側の年額一行化では分類を証明できない／旧バックアップ・未連携・連携差替え・明示手入力。未確認は `complete` で返さず、概要・連携・iDeCoの派生値にも確定値として漏らさない。実際の社会保険区分の法的認定や制度年追加はしない。
