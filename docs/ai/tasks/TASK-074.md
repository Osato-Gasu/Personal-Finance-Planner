---
schema: 1
id: TASK-074
title: "総合サマリーの月末編集が320pxで横にはみ出す問題を直す"
kind: fix
mode: strict
risk: low
status: DRAFT
branch: work/TASK-074
base: 6df6eee750ff860f3212cae7d2d128b43a163dc6
device: true
touches_paths: ["src/styles.css", "src/modules/month-end/month-end-view.ts", "tools/test-portable-build.mjs", "tests/month-end-browser.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-074.md"]
verification: NOT_RUN
runtime: NOT_RUN
ci: NOT_REQUESTED
next_action: "運航が着手許可を照合し、修正前を隔離Edgeで再現"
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
