---
schema: 1
id: TASK-069
title: "家計按分の整数円境界を正確にする"
kind: fix
status: MERGED
mode: strict
risk: high
owner:
branch: work/TASK-069
touches_paths: ["src/domain/checked-arithmetic.ts","src/domain/budget.ts","tests/budget-domain.test.ts","tests/budget-store.test.ts","Personal-Finance-Planner.html","docs/ai/tasks/TASK-069.md"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: "統合済み。両機確認の残りを照合"
shared:
---

# TASK-069｜家計按分の整数円境界を正確にする

報告 #16。[分割と共通条件](../drafts/confirmed-fixes-20261208.md)。

**独立実装レビュー：要。** 端数・極端値での金額の正確性。 正式な候補SHAと受入・回帰の証拠を照合する。別TASKの固定条件は変更しない。

## 範囲・合格条件

金額×basis pointsを最終の既定の円丸めまで正確に評価し、本人額は既定の半端処理、相手額は残差、2人合計は表示上の世帯／各費目集計に一致。安全整数の上限近くの1円差は独立した有理数期待値で検査（例：最大安全整数円×227bpで本人の四捨五入は204463423082620円）。scope/割合の優先、多件集計、日週年周期の月次換算で元来小数となる値は早期丸めしない。その既存換算定義と円確定の層は維持。0／100％、0.5円境界前後、上限・上限外、カテゴリと世帯、通常額と月換算を確認。範囲外を0円・クランプにせず、保存スキーマや按分の業務ルールは変えない。

## 共通の実施条件

- 基準：Project Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`。入口・PROJECT・BACKLOG・関連コードを照合。共通Main読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（AGENTS.md／RULES.md）。新規TASKはProjectの直接適用経路。開始・再開・引継ぎと所定の区切りの最新版照合、既存固定経路の維持、正式採番／作業枝／許可の再照合は運航が担当。既存ルールの改訂なし。担当・方式の途中変更はDEV-03の正規引継ぎで可能。単一書き手、証拠と既存枠を保全する。
- 検証：各受入と関連回帰は合成のみ。固定した候補のProject既定 merge_check（型・lint・format・全体試験・launcher鮮度・差分確認）、正規ビルドと生成単一HTMLを照合。同版の原票・起動経路・試験実行有無を記録。コード変更を入れるTASKはノートPC Windows標準Edgeの隔離プロファイルで既定のポータブル確認と対象の代表操作。バッジの登録済み自宅PC／ノートPCと3段階・管理PCをProject／DEV-05の通常条件で照合する。実機でだけ実証すべき事項は自動試験で代用しない。本人操作の要否もProjectに従い、実データや通常プロファイルでの検証は不要。
- 保存スキーマ、制度ルールの出典・適用期間、既存端数規則、データの分離と保全、外部通信なしの単一HTMLを維持。補助試験・配布物はこのTASKの変更に必要な分だけ。前提と違う実装・仕様が見つかれば影響部分だけ設計へ戻し、独立なTASKは続行。設計レビューは実装レビューではない。本人の実装GO、push／PR・統合等の許可は別。運航の手番であり、本記録は発注しない。

## 着手解釈・実施記録（DEV-01 / DEV-05）

- 適用経路：新規開発（`Osato-Gasu/ai-dev-workflow` 直接適用）。
- 共通規定の最新読取版：`540798c9a37a3f90b84d4185ff47b8e04d1cde0e`（`AGENTS.md`・`RULES.md`）。
- 基準SHA：`fe00ab7e7a2266851ef3d4ba2718a971e42673e3`（`origin/main`）。作業枝：`work/TASK-069`。
- 方式：担当セッション方式（DEV-03）。
- 独立実装レビュー：要（読み取り専用・GPT-6.2 Astra／Medium）。理由：端数・極端値での金額計算の正確性（`src/domain/**`・`strict_when`）。
- 許可範囲：実装・ローカル検証・正規ビルド・隔離プロファイルでのポータブル確認・独立レビュー手配まで許可。push・PR・main 統合は未許可（別途指示待ち）。
- 候補履歴（DEV-05）：
  - 候補1 `1132f60cd9505084ec9a2c3b57dd62495a6462d8`｜担当：実装担当｜判定：独立レビュー R1 FAIL（必須2件：整数＋月換算混在の0.5円境界誤差、MAX_SAFE_INTEGER近傍での世帯／費目集計の端数消失と相手額負値・上限超過見逃し）｜次：自力修正枠（1/1）で有理数集計へ統一。
  - 候補2 `53ff455231b4073fded9d0d2d647524b9a7ddf20`｜担当：実装担当｜判定：独立レビュー R2 FAIL（必須1件：`rationalSharePercent` で巨大分母の個別 `Number` 変換により `NaN` が発生）｜次：スケーリング整数除算へ修正。
  - 候補3 `1b3a0016ba5bc7ed6797d0e2a82bbdb71b60d178`｜担当：実装担当｜判定：独立レビュー R3 FAIL（必須1件：`monthlyExpenseYen` が従来の浮動小数点計算のままだったため、1回18円・年5回で明細7円・集計8円の1円ずれが発生）｜次：`monthlyExpenseYen` も `monthlyExpenseRational` ベースに統一。
  - 候補4 `467681263be2e59d6de28928961986f2575ad176`｜担当：実装担当｜判定：独立レビュー R4 FAIL（必須1件：1回 MAX_SAFE_INTEGER 円・3か月ごとで明細表示が `Number` 除算の丸めで1円ずれる）｜次：明細表示も `checkedRoundRational` による `monthlyExpenseRoundedYenOrNull` へ統一。
  - 候補5 `c50fa75f93628c720399ef685d4b7fcc2cec4718`｜担当：実装担当｜判定：独立レビュー R5 FAIL（必須1件：`monthlyExpenseYen` の浮動小数点丸め上がりにより範囲内の日次明細が追加・更新で誤拒否される）｜次：`state.ts` の検証を `monthlyExpenseRational` に統一し、`monthlyExpenseYen` の浮動小数点丸め上がりを是正。
  - 候補6 `46a15098372b122b4b59afb457461674b86aa1b7`｜担当：実装担当｜判定：独立レビュー R6 FAIL（必須1件：`budget-view.ts` の月換算額ソートが `monthlyExpenseYenOrNull` の近似値比較のままだったため、MAX_SAFE_INTEGER近傍で表示額が1円大きい明細が先に残る）｜次：`compareMonthlyExpense` による厳密有理数比較へ変更。
  - 候補7（本コミット）｜担当：実装担当｜検証（合成データのみ）：`npm run build` PASS（`Personal-Finance-Planner.html` 418,324 bytes）・`typecheck` PASS・`lint` PASS・`format:check` PASS・`npm test` PASS（37 files / 779 tests）・`verify:launcher` PASS・`git diff --check` PASS・`test:portable` PASS（Windows 標準 Edge `158.0.4370.45` 隔離プロファイル、`runtimeRequests=0`・`consoleErrors=0`・`pageErrors=0`）｜次：独立レビュー R7（読み取り専用・GPT-6.2 Astra／Medium）。

## 記録の照合（2026-12-10）

統合後に状態欄を実態へ合わせた追記。過去の記述はその時点の記録として残す。今回は試験・実機確認を実行していない。

- 統合：[PR #81](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/81)。候補（PR head）`1f99bba3f40335fbf903960772165137e2ff639b`、統合コミット `3fcdeaef867e30e20588d57ab1650ef98e25399f`。head と統合コミットのツリー：同一。
- 独立実装レビュー：R7（Astra／Medium）合格・必須0件（候補 3cebfd7、PR #81 本文）。
- 実機：ノートPCの隔離 Edge で統合前・統合後の test:portable 合格（PR #81 本文と担当セッションの返却報告）。
- 未確認：ノートPC以外の各段階の確認、ノートPCの Main バッジ起動。
