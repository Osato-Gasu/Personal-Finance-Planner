---
schema: 1
id: TASK-072
title: "給与の賞与基準日を検証し、燃料の未入力項目を表示"
kind: fix
status: IN_REVIEW
mode: strict
risk: normal
owner: 担当セッション方式（Claude Code・本セッション）
branch: work/TASK-072
touches_paths: ["src/domain/payroll.ts","src/modules/payroll/payroll-view.ts","tests/*","Personal-Finance-Planner.html","docs/ai/tasks/TASK-072.md"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: "候補 a38784d の独立自動再実行と両機（ノートPC・開発PC）の画面確認を運航が手配。PR作成・main統合は別許可まで行わない"
---

# TASK-072｜給与の賞与基準日を検証し、燃料の未入力項目を表示

基点 `3fcdeaef867e30e20588d57ab1650ef98e25399f`、共通最新読取 `540798c9a37a3f90b84d4185ff47b8e04d1cde0e`。 [全体裁定](../drafts/remaining-findings-20261209.md)。実装・起動・実データの読書きは未着手。合成試験を隔離領域で行い、`npm test`、`npm run lint`、`npm run build`、Project正規の `merge_check` と Windows Edge の `npm run test:portable` を同じ候補証拠に紐付ける。生成HTMLは正規ビルドから同期。実機はまずノートPCの許可済み隔離入口、登録済みならProject／DEV-05に従い自宅PCの対象工程も照合。設計担当は発注しない。独立検証・レビューは固定する着手経路に記録する。正規引継ぎで担当・方式の変更可。

**独立実装レビュー：不要。** 承認範囲を既存の検証を早めることと表示上の理由に限定。法定計算・保存・権限・遷移への差分が出るなら着手前に要否を戻す。独立自動再実行とノートPCの画面確認は維持。

1. `adaptAnnualBonuses` が `referenceDate` を新しい行の `paymentDate` として使う分岐で、既存の厳密な日付チェックと揃えて実在する `YYYY-MM-DD` を ID 採番前に検証。対象年は既存のプラン側の整合検証が引き続き担当し、同じ関数に対し日付と年の所有を混ぜない。正常なうるう日、存在しない日・空・非規定形の拒否、ID発行0／保存0を確認。総額同値なら全行を保持。既存一件は0円への変更も含め、元の日付・ID・税保険フラグを保持したまま額だけ変える。異額の複数置換は未承認なら拒否、承認後の0円は空、承認後の正額は検証済み基準日・新ID・両保険フラグtrueの新1行（旧行を残さない）。既存0件からの正額も新1行、0円は従来どおり空。日付を使わない分岐は不要な日付入力を拒まない。この既存分岐と置換確認を合成対照に含める。
2. `calculatePayrollPracticalResult` の燃料欄の非算出理由を、空欄（出勤日数、往復距離、燃費、ガソリン単価の安定したフィールド識別子）で呼び出し側に渡す。任意の診断結果の拡張とし、既存の数値／null出力と `calculateEstimatedGasolineYen` の契約は不変。全空欄は入力が必要と案内、一部入力なら不足項目だけ示す。0と空欄を混同せず、燃費0は従来どおり不正。通勤なしは従来どおり完全な0とし、不要な不足を出さない。`legacy-monthly` と `car-daily` は既存どおり燃料算出が参照される場合のみ診断する。法定給与、通勤手当、賞与、保存・連携、税、端数を変えない。全空欄／部分／全入力／明示0／不正／通勤なし、保存再読込とUIのラベル、TASK-062の残業入力・配置の無変更を合成対照。

## 作業記録（work/TASK-072）

- **版と読取。** 共通 `Osato-Gasu/ai-dev-workflow` のリモート `main` 完全SHA `540798c9a37a3f90b84d4185ff47b8e04d1cde0e` で、ルートの `AGENTS.md`（開発作業の入口）と `RULES.md`（DEV-01〜DEV-05）を読取。Project 基点は `3fcdeaef867e30e20588d57ab1650ef98e25399f`（着手時のリモート main と一致）。本TASK記録は設計枝 `e39c0e6860a4a114023ba33c9be33668948d9ac0` から持ち込んだ。
- **担当・方式。** 担当セッション方式（DEV-03）。実装と初回の自動試験は本セッションが担当する。独立実装レビューは本TASKの記録と本人指示により不要。ただし Project の `risk_paths`（`src/domain/**`）に該当するため、この要否は本TASKの判断を採り、運航が再判定できる旨を記す。独立自動再実行は運航が別担当で行う（維持）。
- **許可。** 実装は本人のGO済み。作業枝 `work/TASK-072` への push は候補まで許可。PR 作成・main 統合は範囲外で未許可。
- **着手前の照合（TASK-062）。** PR #76（枝 `work/TASK-062`、基点 `2662dcd`、main に対して DIRTY）の変更のうち `src/modules/payroll/payroll-view.ts` が本TASKと同じファイルに当たる。TASK-062 は賞与欄の並べ替えと残業欄の刻み表示（フォーム組立部分と残業欄の装飾）、本TASK は結果欄への不足項目の案内で、変更箇所は別。試験マージ（`git merge-tree`）では源ファイルの競合はなく、衝突は生成物の単一HTMLのみ。判定は競合なしで、実装に進む。統合時には生成HTMLを正規ビルドで再生成し、賞与欄・残業欄の差分を再照合する。
- **実機確認。** 両機は「ノートPC」と「開発PC（登録済み）」。自宅PCは対象外。開発PC側の受け口セッションは候補完成時に運航が手配する。本作業では手配・起動しない。
- **作業領域。** DEV-01 の `work/<repo>/TASK-072/{checkout,evidence,tmp}`。正規の clone は作業に使わない。npm キャッシュは開発用の `cache/npm` を使う。
- **着手解釈（実装担当）。**
  - 今回変えること：(1) `adaptAnnualBonuses` の新規行の分岐で `referenceDate` を ID 採番の前に検証する。(2) `calculatePayrollPracticalResult` で燃料が未計算のときだけ、空欄のフィールド識別子を任意の診断項目として返す。(3) 給与の結果欄に不足項目の案内を表示する。(4) 合成試験、生成HTML、本記録。
  - 守る境界：法定給与、残業、通勤手当、賞与額、税・社会保険、端数、保存形式と既存データ、`calculateEstimatedGasolineYen` の契約、TASK-062 の入力順と残業刻み表示。
  - 合格：本TASKの1・2の全項目を合成試験で確認し、`merge_check`・`test:portable`・`build` と既存試験が通ること。

## 検証結果（候補 `a38784d7ea189c3229ac6fda633de9a07426752b`）

- **候補。** 作業枝 `work/TASK-072` の `a38784d`（基点 `3fcdeaef`）。本節は記録のみの後続コミットで、候補の内容は変えていない。
- **merge_check（PROJECT の `merge_check` 全項目）。** `npm run typecheck`・`lint`・`format:check`・`test`（39ファイル・820件 すべて成功。うち新規 `tests/task-072-payroll.test.ts` 19件）・`verify:launcher`（単一HTMLの鮮度 PASS）・`git diff --check <基点> <候補>`。すべて終了コード0。
- **test:portable（Windows・Edge 158）。** `npm run test:portable` は終了コード0。file:// の給与画面・手取り連携・保存の回帰チェックが通り、`consoleErrors=0`・`pageErrors=0`・`runtimeRequests=0`。ただし、この試験は新しい不足項目の案内要素（`payroll-fuel-missing`）を個別に検査していない。案内文は単体試験で確認し、画面での表示は両機の確認で見る。
- **合成対照（追加の確認）。** 賞与：うるう日の受理、存在しない日・空・非規定形の拒否（採番0回）、0円は日付を読まず空、既存1件の額変更・0円化は日付を使わないため受理、同額は全行保持、複数の未承認置換は拒否、承認後の0円は空・正額は検証済み日付の新1行。日付の実在判定は、暦の関数と 1990〜2110 年の全組み合わせで一致を確認。燃料：全空欄・一部空欄・全入力（4216円、式どおり）・明示0は空欄扱いしない・燃費0は従来どおり拒否・通勤なしは診断なし・car-daily・保存の再読込後も同じ空欄。
- **変更の検査（mutation）。** 新規行の日付検証を外すと2件、燃料の診断を外すと4件の試験が失敗することを確認し、元に戻した（ハッシュ一致）。
- **TASK-062 との照合（候補の後）。** 候補と `origin/work/TASK-062` の試験マージでは、衝突は生成HTMLの `Personal-Finance-Planner.html` のみ。`payroll-view.ts` は自動マージ可能。統合時は生成HTMLを正規ビルドで再生成する。
- **環境の注記。** この環境では `npm run` が既定のシェル（cmd）で `node_modules/.bin` を解決できなかった。そこで各回の実行だけに `--script-shell`（pwsh）を付けて、同じ package.json のスクリプトを実行した（設定ファイルは変えていない）。一時領域は作業領域の `tmp` に向けた。
- **未確認・残る条件。** 独立自動再実行（運航が別担当で実施）。両機（ノートPC・開発PC）の画面確認と、給与画面で案内文が出ることの目視確認（本人・運航）。PR作成と main 統合は範囲外で未実施。独立実装レビューは本TASKの判断により不要（risk_paths の該当は上記の作業記録に記載どおり）。

## 現行 main 追従（2026-12-12、未統合）
- main `ee7614c439e8517e1166c79292974a53f3dc3b05` への追従で賞与0円の仕様が TASK-084 と衝突。統合済み TASK-084 の「既存1行を0円にすると削除」を維持し、TASK-072 の新規行作成前の日付検証・燃料案内を重ねた。上記の0円保持に関する旧記載・旧試験は候補時点の履歴であり、追従版には適用しない。
- 本候補は未統合。機械試験・候補実機確認・ノートPC確認などの結果を固定候補と照合するまで DONE としない。