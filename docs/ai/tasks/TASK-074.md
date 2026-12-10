---
schema: 1
id: TASK-074
title: "総合サマリーの月末編集が320pxで横にはみ出す問題を直す"
kind: fix
mode: strict
risk: low
status: MERGED
branch: work/TASK-074
base: 6df6eee750ff860f3212cae7d2d128b43a163dc6
device: true
touches_paths: ["src/styles.css", "src/modules/month-end/month-end-view.ts", "tools/test-portable-build.mjs", "tests/month-end-browser.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-074.md"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: "ノートPCでの同等確認と ed080d5 追加分の再レビューの記録を照合"
---

# TASK-074｜総合サマリーの月末編集の横はみ出しを直す

## 根拠と範囲

TASK-071 の Windows Edge 158.0.4370.61／隔離プロファイルのポータブル確認で、css viewport 320px に対して `clientWidth=320`、`scrollWidth=326`、`amountRight=143` を観測したとの運航報告。基点 `3fcdeaef867e30e20588d57ab1650ef98e25399f` でも同じ手順・結果。本人決定により別TASKとし、TASK-071 の候補・試験・過去判定・取り込み順・許可は変更しない。原票は TASK-071 運航の確認記録（添付の前後両原票は設計時未取得）。現行 Main `6df6eee750ff860f3212cae7d2d128b43a163dc6` の [既存チェック](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/6df6eee750ff860f3212cae7d2d128b43a163dc6/tools/test-portable-build.mjs#L6973-L7000) を照合：返済計画リンクのクリック前に文書全体と `.month-end-editor` 内の先頭金額入力を同時に測る。金額入力の右端143は幅内なので、それ単体が原因とは判定しない。TASK-052 の [以前の360/375修正](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/6df6eee750ff860f3212cae7d2d128b43a163dc6/docs/ai/tasks/TASK-052.md) と共存させる。

対象：この再現経路で横突き抜けを生む月末編集欄またはその親配置の局所修正。まず同じ状態を現在の Main の隔離単一HTMLで再現し、画面全体と原因要素・親要素、CSS制約（最小幅・折返し・余白等）を原票で切り分ける。実際の原因がこの領域外なら範囲を勝手に広げず切り分けを設計へ返す。現行Mainで再現しなくなっている場合は、旧基点の再現対照と解消差分を照合し、根拠なしの変更を入れない。入口や再現状態を変えて出なかっただけでは解消扱いにしない。

対象外：全画面の再配置、返済計算・日付解釈・端数・範囲・保存／移行／履歴・ステッパー／44pxの既存契約・経路・外部通信・通常プロファイル。HTML は正規ビルドで単一配布物へ反映し、生成物だけを手編集しない。原因を隠す `overflow-x:hidden/clip` の追加や拡大率変更、操作を隠す、横スクロールを新設する、試験閾値やfixtureの弱体化は不可。既存の意図した別領域のスクロールは変えない。

## 合格条件

1. **原因を再現して直す。** 同じ合成状態・同じブラウザー／日本語環境／表示設定で、修正前と後の文書 `clientWidth`／`scrollWidth`、原因側のDOM位置・親との関係、同じ対象版のスクリーンショットまたは数値原票を残す。基準と候補は製品SHA＋HTML SHA-256 で結び、旧観測326との差だけでなく、原因に対応した差分であることを示す。測り方は両版同じ。報告のEdge版に揃えられない場合は、運航が承認した同一のWindows Edge版で両版を再度突き合わせ、版差と採否を残す。
2. **320 / 360 / 375 / 1280 CSS px で操作が収まる。** 320と375の既存厳密比較を維持し、当該画面では4幅の全てで `clientWidth=指定幅` かつ `scrollWidth<=clientWidth`。同じ初期状態・既存借入のある合成状態と「借入を追加」の後を確認し、初期ロードと再描画後に、対象年月、金額・出所等の入力、増減ボタン、下書きを保存、初版を確定または訂正版を確定、借入がある場合の「この借入を下書きから外す」など、状態上存在する既存操作に限り表示・操作の矩形が範囲内でフォーカス・入力・クリックできる。既存の可否や文言は変えず、新しい取消操作は設けない。見出しや長いID等の静的文字は折返し等で読めるようにする。長い借入先名などの1行入力は従来の入力型のまま、カーソル移動・選択で全文を確認・編集できればよく、本文の横はみ出しを起こさない。追加後の既存360/375対照と広幅での表示を退行させない。再現入口と返済計画への移動／総合サマリーへの戻りを維持する。
3. **表示以外を変えない。** 対象の合成状態で閲覧・画面幅変更だけの保存変更なしを対照し、正規の入力・下書き保存・確定・再読込と、既存の未保存変更の扱いは今までどおり。既存の数値キー・下書き・改版・経路分離・バックアップ・オフラインの回帰を維持。同一候補で Project の `merge_check`（型・lint・整形・単体等）、`npm run verify:launcher`、Windows上の標準Edgeで `npm run test:portable` を完走し、増設の正負例を含めて確認。別原因が新たに止めれば、スキップや閾値緩和ではなく現行Main対照で帰属と未達を記録する。既存のテスト履歴とTASK-071を上書きしない。

## 実施・受け渡し

Projectの [現行規定](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/6df6eee750ff860f3212cae7d2d128b43a163dc6/docs/ai/PROJECT.md) と直接適用の共通規定（今回の読取 `540798c9a37a3f90b84d4185ff47b8e04d1cde0e` の AGENTS.md・RULES.md）に従う。着手時に運航が同番号・最新Main・並行作業の差分を再照合。正式 Edge の再現は Windows ノートPCの隔離領域・合成データで行い、別担当が同じHTMLの狭幅・操作性を独立検証。通常のバッジ確認は共通 DEV-05 と Project に従い、自宅PC・ノートPCの各端末の実在するバッジ入口・版・保存分離・担当を着手前に照合する（実機のポータブル確認とは別）。絶対パス、プロファイルの実値や利用者情報は公開リポジトリに載せない。設計枝は実装枝ではない。

独立実装レビュー：不要（局所表示だけ・保存等の挙動を変更しない設計のため。共通入力タイミング、保存、生成・通常起動の契約まで触れる必要が判明した場合は、影響の内容に基づき要否を再裁定する）。独立Browser検証は別に必要。既存の適用手続で一人の書き手と証拠を保てば担当／方法は途中で変更可。実装・実機・push・main は運航が各許可を照合する。設計・TASK化のみ、起動・実装・試験・正式検証は未実施。

## 設計レビュー

`4affd45acb7ec63ad223b21998f980aee4d42eb8` を Astra／Medium が独立・読み取り専用で照合。必須1件・任意1件を採用：実在する状態別操作と長い単一行入力の確認に修正し、実際の再現画面名へ変更。`d777a2808cd54e4d8fcfcdd3f46cda2e267346fa` の再レビューは設計 PASS（必須0件）。DRAFT は着手前の状態を表し、実装・実機・候補の判定は未実施。設計確定・運航への引き渡しのみ。

## 実装記録（作業枝 work/TASK-074）

### 着手解釈（実装担当・初回変更前）

- 今回変えること：月末編集の出所テキスト入力（実績と借入の両方）に限り、親の幅に収まる幅を当てる。`src/modules/month-end/month-end-view.ts` で入力に専用の class を付け、`src/styles.css` の `.month-end-editor` 配下の1規則で幅を親に合わせる。試験は既存の 320・375 の厳密比較を残し、360・1280 と「借入を追加」後の操作確認を追加する。
- 守る境界：全体の `fieldset input { width: auto }` 規則は変えない。金額欄、借入先名、保存・下書き・確定・訂正の経路と文言、数値キー、ステッパー、既存の試験閾値は変えない。`overflow-x` の隠蔽、拡大率、横スクロールの新設は行わない。HTML は正規ビルドで同期し、生成物を手編集しない。
- 合格：TASK-074 の合格条件 1〜3。修正前後の数値は同じ手順・同じ版の表で示す。
- 独立レビュー：記録の「不要」裁定は表示のみの変更を前提にしていた。しかし Project の `risk_paths` に `Personal-Finance-Planner.html` が含まれ、候補がこれを変えるため、PROJECT の独立レビュー条件を満たすとして再判定し「要」とする。実装に関わらない読み取り専用の別担当によるレビューと、別担当のブラウザー確認を同一の候補SHAに対して行う。

### 修正前の基準（同じ手順）

- 基点 3fcdeaef と現行 main 6df6eee7 は、既定の試験で `clientWidth=320`、`scrollWidth=326`、`amountRight=143` の同一の失敗。
- 突き出す要素は「出所」入力（CSS 幅 243.59px）と、その親の label（幅 265.19px、右端 326.19px）。金額欄は幅内。

### 修正（候補）

- 出所入力に class `month-end-source` を付け、出所欄を含む label を `flex-wrap: wrap`、`min-inline-size: 0` とし、入力に `min-inline-size: 0` を当てた（`src/styles.css` の `.month-end-editor` 配下の2規則）。全体の `fieldset input` 規則は変更していない。
- 修正の過程で、出所入力を親幅 100% にする案は 1280px の表示を変えたため採らなかった（1280px で出所欄が 243.59px から 247.69px／281.19px に広がった）。現在の案は親が狭いときだけ折り返し・縮小し、1280px・375px の表示は変わらない。
- 狭幅の試験 `testMonthEndNarrowLayout` を追加（既存の 320・375 の厳密比較は変更していない）。修正前の HTML では 320px で `scrollWidth 326`、範囲外 12 要素で失敗する。

### 検証（候補 ed080d5、製品 HTML SHA-256 `d40f6c46…`）

- `npm run test:portable`（msedge、固定 HTML SHA）: exit 0。狭幅の試験は 320・360・375・1280px の各幅で、初期状態・借入追加・編集と増減・下書き保存・再読込での保存内容の確認・取り外し・訂正版の確定（Rev2〜Rev5）まで通過。
- merge_check: `npm run typecheck`、`npm run lint`、`npm run format:check`、`npm test`（820 件）、`npm run verify:launcher`、`git diff --check` は exit 0。
- 独立レビュー（読み取り専用、Codex）: 候補 `d3cbde0` は必須 2 件で FAIL（試験の状態の揃え方、確定操作の未実行）。候補 `b2ff030` で両方とも解消し PASS（必須 0 件）。`ed080d5` は保存内容の再読込照合のみの追加で、この追加分はレビュー未了（製品不変、試験のみ）。
- 独立ブラウザー確認（別担当、Edge 158.0.4370.61、隔離プロファイル、合成データ）: 修正前後の HTML で同じ手順を実施。320px は scrollWidth 326 → 320、範囲外要素 12 → 0、操作不能 0、目視で出所欄の切れが解消。360px は枠外の出所ラベル 6 → 0。375・1280px は退行なし（1280px の出所欄幅は修正前と同一）。

### 修正前から残る既知の事項（本 TASK の範囲外）

- 320px で借入の元本金額欄（幅 166px）の末尾が見切れる（値 1001 で末尾の 1 が見えない）。金額欄の幅の扱いは本 TASK で変えていない。
- 320px で「訂正理由」の見出しが縦に折れる。

この2件は別 TASK（TASK-075）として確定済み。本 TASK では変更していない。

## 統合・統合後確認（DEV-05）

- 本人の統合許可（2026-12-09、統合後の確認まで）に基づき、PR #84（https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/84）を期待 head `550c35669dc9dff0c4bd79fbb10b3660781a010e` に拘束して `main` へマージ。
- merge commit `1e05d583bca0f1d9edd5b00e18a6dbef2e219027`（2026-12-09T06:18:27Z）。統合後の `main` の木は候補 `550c356` と差分なし。
- 統合後確認（`main` 1e05d58、作業領域は clean）：
  - `npm run build` 成功。生成 `Personal-Finance-Planner.html` の SHA-256 は `d40f6c466892e2efe47754125783e8445a9b800f11da57dadd32e93e1144d8ed` で候補と一致。
  - `npm run test:portable`（msedge、`PORTABLE_HTML_SHA256` で上の値に固定）: 成功。狭幅の試験は 320・360・375・1280px すべて合格。
  - merge_check：`npm run typecheck`、`npm run lint`、`npm run format:check`、`npm test`（39 files、820 tests）、`npm run verify:launcher`、`git diff --check` すべて exit 0。
- 未確認・残り：ed080d5 で追加した再読込照合は Codex による再レビュー未了（試験のみ）。ノートPC での同等確認は未実施（本 PC のみ）。controlCount の期待ラベル照合は未実装（任意項目）。
- 作業領域と証跡は片付けず保持する。

## 記録の照合（2026-12-10）

統合後に状態欄を実態へ合わせた追記。過去の記述はその時点の記録として残す。今回は試験・実機確認を実行していない。

- 統合：[PR #84](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/84)。候補（PR head）`550c35669dc9dff0c4bd79fbb10b3660781a010e`、統合コミット `1e05d583bca0f1d9edd5b00e18a6dbef2e219027`。head と統合コミットのツリー：同一。
- 独立実装レビュー：本記録のとおり。ed080d5 で追加した再読込照合の再レビューは未了。
- 実機：本記録の「統合・統合後確認」のとおり。
- 未確認：ノートPCでの同等確認、ed080d5 の再レビュー、controlCount の期待ラベル照合（任意）。
