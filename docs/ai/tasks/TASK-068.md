---
schema: 1
id: TASK-068
title: "無効プランを採用せず賞与日付の理由を区別する"
kind: fix
status: READY
mode: strict
risk: high
owner:
branch: work/TASK-068
touches_paths: ["src/domain/calculation-pipeline.ts","src/domain/take-home-current-context.ts","src/domain/linked-value.ts","src/domain/payroll.ts","src/modules/take-home/take-home-view.ts","src/modules/payroll/payroll-view.ts","tests/*","Personal-Finance-Planner.html","docs/ai/tasks/TASK-068.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "設計確定。運航が着手条件と本人の実装GOを照合（未着手）"
shared:
---

# TASK-068｜無効プランを採用せず賞与日付の理由を区別する

報告 #17・#20・#9。[分割と共通条件](../drafts/confirmed-fixes-20261208.md)。

**独立実装レビュー：要。** 有効プランの選択と給与入力の検証契約。 正式な候補SHAと受入・回帰の証拠を照合する。別TASKの固定条件は変更しない。

## 範囲・合格条件

#17：legacy-manualを選ぶ既存経路は無効を採用しない。確認できた `runCalculationPipeline` はfixture用の経路で、固定Mainの製品ソースに同関数の呼出元はない。製品の通常経路では現時点で新たな不具合根拠なし。現在年の選択はactiveを要求し、明示リンクには現行状態検証（state.ts:824–843）が適用される。両経路は回帰で確認し、すでに満たしている処理を書き換えない。既存fixtureでは先頭無効＋後続有効／無効だけを確認し、呼出元の契約を保つ。製品では同じ仕様に反する到達路を運航原票・正規の呼出元で確認できた分だけ修正。通常経路の不具合を立証できないときは「fixture修正／製品影響未確認」と記録し、別の機能変更を加えない。
#20：無効が複数なら任意の1件を代表として表示・連携せず、無効複数を明示し、既存の一覧・個別編集を使う。唯一の無効表示、唯一の有効選択、複数有効の曖昧状態、人物・年の制約を保つ。配列順を反転しても結果と導線は同等。
#9：給与賞与の実在しない日／不正形式と、実在するが給与対象年と異なる日を独立した理由にする。正常なうるう日、存在しない日、正しい別年、両方に当たる入力は日付不正を先に通知。保存不成立時は値不変。妥当性や別画面の既存検証、TASK-062の配置・残業刻み幅・賞与の扱いは変えない。テストは#062と同じ合成給与の境界を照合し、表示修正が必要な場合だけ共有ファイルの着手・取り込みを調整。

## 共通の実施条件

- 基準：Project Main `5c984dd89c5ddee659efb32efeb61b6d27fb637f`。入口・PROJECT・BACKLOG・関連コードを照合。共通Main読取版 `79e2878ca74b3a555bcfcf2167eba7cee79b6b03`（AGENTS.md／RULES.md）。新規TASKはProjectの直接適用経路。開始・再開・引継ぎと所定の区切りの最新版照合、既存固定経路の維持、正式採番／作業枝／許可の再照合は運航が担当。既存ルールの改訂なし。担当・方式の途中変更はDEV-03の正規引継ぎで可能。単一書き手、証拠と既存枠を保全する。
- 検証：各受入と関連回帰は合成のみ。固定した候補のProject既定 merge_check（型・lint・format・全体試験・launcher鮮度・差分確認）、正規ビルドと生成単一HTMLを照合。同版の原票・起動経路・試験実行有無を記録。コード変更を入れるTASKはノートPC Windows標準Edgeの隔離プロファイルで既定のポータブル確認と対象の代表操作。バッジの登録済み自宅PC／ノートPCと3段階・管理PCをProject／DEV-05の通常条件で照合する。実機でだけ実証すべき事項は自動試験で代用しない。本人操作の要否もProjectに従い、実データや通常プロファイルでの検証は不要。
- 保存スキーマ、制度ルールの出典・適用期間、既存端数規則、データの分離と保全、外部通信なしの単一HTMLを維持。補助試験・配布物はこのTASKの変更に必要な分だけ。前提と違う実装・仕様が見つかれば影響部分だけ設計へ戻し、独立なTASKは続行。設計レビューは実装レビューではない。本人の実装GO、push／PR・統合等の許可は別。運航の手番であり、本記録は発注しない。
