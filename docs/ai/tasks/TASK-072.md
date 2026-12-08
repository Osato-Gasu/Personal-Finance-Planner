---
schema: 1
id: TASK-072
title: "給与の賞与基準日を検証し、燃料の未入力項目を表示"
kind: fix
status: DRAFT
mode: strict
risk: normal
branch: work/TASK-072
touches_paths: ["src/domain/payroll.ts","src/modules/payroll/payroll-view.ts","tests/*","Personal-Finance-Planner.html","docs/ai/tasks/TASK-072.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "運航が本人の実装GO・適用版・作業先を照合"
---

# TASK-072｜給与の賞与基準日を検証し、燃料の未入力項目を表示

基点 `3fcdeaef867e30e20588d57ab1650ef98e25399f`、共通最新読取 `540798c9a37a3f90b84d4185ff47b8e04d1cde0e`。 [全体裁定](../drafts/remaining-findings-20261209.md)。実装・起動・実データの読書きは未着手。合成試験を隔離領域で行い、`npm test`、`npm run lint`、`npm run build`、Project正規の `merge_check` と Windows Edge の `npm run test:portable` を同じ候補証拠に紐付ける。生成HTMLは正規ビルドから同期。実機はまずノートPCの許可済み隔離入口、登録済みならProject／DEV-05に従い自宅PCの対象工程も照合。設計担当は発注しない。独立検証・レビューは固定する着手経路に記録する。正規引継ぎで担当・方式の変更可。

**独立実装レビュー：不要。** 承認範囲を既存の検証を早めることと表示上の理由に限定。法定計算・保存・権限・遷移への差分が出るなら着手前に要否を戻す。独立自動再実行とノートPCの画面確認は維持。

1. `adaptAnnualBonuses` が `referenceDate` を新しい行の `paymentDate` として使う分岐で、既存の厳密な日付チェックと揃えて実在する `YYYY-MM-DD` を ID 採番前に検証。対象年は既存のプラン側の整合検証が引き続き担当し、同じ関数に対し日付と年の所有を混ぜない。正常なうるう日、存在しない日・空・非規定形の拒否、ID発行0／保存0を確認。総額同値なら全行を保持。既存一件は0円への変更も含め、元の日付・ID・税保険フラグを保持したまま額だけ変える。異額の複数置換は未承認なら拒否、承認後の0円は空、承認後の正額は検証済み基準日・新ID・両保険フラグtrueの新1行（旧行を残さない）。既存0件からの正額も新1行、0円は従来どおり空。日付を使わない分岐は不要な日付入力を拒まない。この既存分岐と置換確認を合成対照に含める。
2. `calculatePayrollPracticalResult` の燃料欄の非算出理由を、空欄（出勤日数、往復距離、燃費、ガソリン単価の安定したフィールド識別子）で呼び出し側に渡す。任意の診断結果の拡張とし、既存の数値／null出力と `calculateEstimatedGasolineYen` の契約は不変。全空欄は入力が必要と案内、一部入力なら不足項目だけ示す。0と空欄を混同せず、燃費0は従来どおり不正。通勤なしは従来どおり完全な0とし、不要な不足を出さない。`legacy-monthly` と `car-daily` は既存どおり燃料算出が参照される場合のみ診断する。法定給与、通勤手当、賞与、保存・連携、税、端数を変えない。全空欄／部分／全入力／明示0／不正／通勤なし、保存再読込とUIのラベル、TASK-062の残業入力・配置の無変更を合成対照。
