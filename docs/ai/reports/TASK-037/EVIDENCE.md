# TASK-037 分離の原因調査

## 対象と隔離

- 基準Main `1c6ade29e6ac0dec35ac4f309ae2de64badc88b4`、DRAFTの元コミット `9b66f841d4d870ea5d7e92674bae34875764e53b`。TASK-036の証拠 `af1d9c38c17bcb566242bdca4d75b10350d64a1f` と試験候補 `a2ebae52f73045ff8bb701ed013fa1e1d796ad18` は参照のみ。基準・候補のGit blobと現作業領域の製品HTMLはバイト一致（Git blob `d393ba12064b8d72f7849ee27ac1969d36254537`）。再ビルド・製品変更なし。
- Windows、Node.js 24.19.0、Playwright Core 1.62.1。Edge 158.0.4370.45／Chrome 158.0.8127.38をチャネル固定で個別に起動し、CDPの `Browser.getVersion` で確認。ヘッドレス、各ブラウザーに新規の `primary`（主試験）、`control`（対照）、`legacy`（別の初期条件）用ユーザーデータディレクトリーを明示。主試験と旧キー試験ではA/Bを同じコンテキストの別トップレベルページにし、同一オブジェクトとopenerなしを確認した。対照だけは主試験とは別プロファイル。実プロファイルには接続しない。
- HTMLにHTTPリソースなし。コンテキストをoffline指定し、HTTP(S)ルートも明示遮断。観測したページの許可済みローカル文書以外のリクエストとpage errorはいずれのブラウザーも0。最初の最小HTMLでは `navigator.onLine` がtrueと報告されたため、この値は遮断の証拠にしていない。OS全体やブラウザー背景通信の監査ではない。

## 経路の同一性・物理的な分離

| 対象 | Windows実パスの試験部分 | 期待・観測とも一致したfile URLの試験部分 |
| --- | --- | --- |
| A 製品 | `<RUN>\A 分離\product.html` | `file:///<RUN-URL>/A%20%E5%88%86%E9%9B%A2/product.html#/budget` |
| B 製品 | `<RUN>\B 分離\product.html` | `file:///<RUN-URL>/B%20%E5%88%86%E9%9B%A2/product.html#/budget` |
| A 最小 | `<RUN>\A 分離\minimal.html` | `file:///<RUN-URL>/A%20%E5%88%86%E9%9B%A2/minimal.html` |
| B 最小 | `<RUN>\B 分離\minimal.html` | `file:///<RUN-URL>/B%20%E5%88%86%E9%9B%A2/minimal.html` |

`<RUN>` はWindowsの一時領域に作成した `TASK-037 probe OWDXkt` の実パス、`<RUN-URL>` はそのURL表記（`TASK-037%20probe%20OWDXkt` で終わる）。Projectの規定によりユーザー領域の絶対パスは載せず、正確な展開値はローカル実行出力にのみ残した。各ファイルで作成先と `realpath` が一致し、最終要素はシンボリックリンクではない。A/Bの `realpath` とURLはそれぞれ別。ナビゲーション後に `page.url()` とページの `location.href` を期待値と完全一致させ、`fileURLToPath(location.href)` も各実パスと照合した。製品のルートは双方同じ `#/budget`。各A/Bのファイルを読み戻して同一バイトを確認した。

- 製品HTML SHA-256 `ff3d3e43b2595d335bf79e5aed476cd2f519fcf46d9b0d83a0482c293b3c6b56`
- 製品なしHTML SHA-256 `5e0fd3a0e400f0a4afd648a8dd43ee61e901f90f740c5d72818d0b13b3bc73b5`。内容はBOMなし・末尾改行なしの `<!doctype html><meta charset=utf-8><title>TASK-037 app-free probe</title><p>Offline synthetic probe</p>`。組み込みスクリプトも製品キーもない。操作は隔離試験の評価スクリプト。

## 比較結果

| 比較（両ブラウザーで同じ結果） | 観測と切り分け |
| --- | --- |
| 最小HTML A/B、同一コンテキスト | 初めは空。Aだけが汎用キー `TASK-037:probe:shared` に `synthetic-A` を書くと、既に開いていたBがAの正確なURLを持つ `storage` イベントを受け取り、Bの再読込後も同じ値を取得した。Bの同じキーへの `synthetic-B` でAからもBの値が見えた。製品コード／旧キーなしで共有を再現。 |
| 製品HTML A/B、同一コンテキスト | Aは費目「TASK-037 合成費目A」1,234円を画面から保存。A再読込で保持。Bはファイル選択・入力なしに費目を表示。B初期化トレースは `getItem(personal-finance-planner:state:v10) = hit` の1件のみで、v9〜v1の読取も初期化での書込もなし。A/Bから取得したv10保存文字列は完全一致。 |
| 別プロファイルのB（対照のみ） | 汎用キーもv10も製品起動前に欠損。BはAの費目を表示しない。A/Bの分離合格には算入しない。 |
| v1だけの別初期条件、A/B同一コンテキスト | Aの最小HTMLから旧版の合成値をv1キーにだけ投入。B製品起動時にv10〜v2がmiss、v1がhit、続いてv10の既存確認はmiss、v10に書込。Bに旧合成名が展開され、続いてAの製品HTMLでも同じ新v10を取得。v1元バイトは不変。旧版の自動読込も別に存在するが、現行v10の再現には関与していない。 |
| 最小HTMLで仮のパス別キー | 同じストアでA/Bが自分の `location.pathname` をキーに含めると、互いの通常読取では混ざらずA再読込でも保持。ただしBがAのキーを明示すると読める。論理分離の成立と、アクセス制御ではないことを確認。 |
| 最小HTMLで書込の直列化候補 | 両ブラウザーでWeb Locks APIがあり、Aが保持した名前にBが `ifAvailable` で入ると取得不可。共有コンテキスト内におけるロック競合だけを実測。製品の書込・障害回復の証拠ではない。 |

- 現行v10の共通バイトSHA-256はEdge `58cf801c584d8cef2fed8bab1b1440333acbf8ef58a616f58e270f35f1fd0224`、Chrome `11a428d745eef04456ce57c5320d62d97ac957729a905759a082e5ffad6e8928`。各ブラウザー内でA/B一致を比較したもので、ブラウザー間での一致は求めない。
- 旧版の合成データは `schemaVersion: 1`、`activeRoute: "budget"`、本人1名（ID `probe-self`、表示名「TASK-037 旧版合成A」）、`takeHomeInputs`、`incomeTargets`、`links`、`livingExpenses`、`contributionSources` は空。元SHA-256 `011d705783cf685f86ce5d1ef3782635b0f1b7eaf2b6a5ae2dac2cd34e2968cd`、移行後v10 `f8c67288c50d9cdb2b5b7de5cb17131ef388a811cfb37408608a44534380abeb`（両ブラウザーで同じ）。直接書込は最小HTMLでの合成プローブと旧キー分岐の準備だけ。現行製品の入力はUIのみ。
- トレースは文書起動前に `Storage.prototype.getItem/setItem` を引数を変えず本来の関数へ委譲し、localStorageでの操作名・キー・存在有無のみ採取。B初期ロード時のトレースは診断用の明示読取より先に採取。起動前にv10からv1までがすべて空の状態とv1単独の状態を分け、現在の保存を旧版と誤認しないようにした。
- ソース上も [startApp](../../../../src/app/app.ts) が `browserWindow.localStorage` を [StorageRepository](../../../../src/data/storage-repository.ts) に渡し、`load()` が共通v10を最優先で返す。v10がないときはv9〜v1の順で検索して同じ共通v10へ保存する。Bで見えた直接原因は、A/Bがブラウザーで同じストアを共有し、アプリがパスを区別しない現在キーを読む組合せ。
- file URLのoriginをパス別の分離根拠にできない。URL標準はfileの場合をブラウザーに委ね、Web Storageはストレージ領域をoriginに関連づける。今回は上記2ビルドでの実測であり、他ブラウザーへ一般化しない。[WHATWG URL — Origin](https://url.spec.whatwg.org/#concept-url-origin) / [WHATWG HTML — Web storage](https://html.spec.whatwg.org/multipage/webstorage.html#dom-localstorage-dev)

今回、新しい保存・移行方式、Windowsの別名パス（大小文字・ジャンクション・UNC等）、他OS・他ブラウザー・実プロファイル、アプリの書込失敗／クラッシュ時動作、分離後の実JSON往復は未検証。実ダウンロードの証拠はTASK-036の読み取り専用記録を参照した。上の診断完走は分離受入のPASSではない。
