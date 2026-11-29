# Personal Finance Planner

**暮らしと資産プランナー**は、給与・手取り・家計・NISA・iDeCo・ライフプラン年間キャッシュフローを同じブラウザ内で試算するローカルファーストWebアプリです。

## 現在の状態

- 設計基準: v0.2
- 実装状態: M1横断アーキテクチャスパイク
- 対象: 日本国内の個人利用
- 保存方式: 初期版はブラウザ内保存とJSONバックアップ
- 計算結果: 税務・社会保険・投資判断を代替しない概算

## 主要画面

- 総合サマリー
- 給与計算
- 手取り計算
- 家計簿
- NISA + iDeCo
- 総合サマリ内の将来資産シミュレーション
- 設定

ライフプランは、保存した基準日の投資後手残りを固定して暦年へ展開し、登録した収入・支出イベントだけを加減算します。給与、税、社会保険、生活費、投資額、制度または運用成果の将来予測ではありません。

## 開発と利用

開発時はsource moduleを分離したままViteを使用する。

```text
npm install
npm run dev
```

配布用HTMLは`npm run build`でrepository rootの`Personal-Finance-Planner.html`へ生成・同期する。end userはこのHTMLをダブルクリックするだけで起動でき、利用時にHTTP server、Node.js、npmは不要である。JavaScriptとCSSはHTMLへinlineされるため、このHTMLだけを別folderへコピーしても利用でき、runtimeの外部通信も行わない。

`npm run test:portable`はbuild後のHTMLだけを別folderへコピーし、system EdgeまたはChromeの`file://`でroute、browser history、reload、保存、runtime通信なしを検証する。

Stateは同じfile pathのlocalStorageへ保存される。HTMLの移動・folder名変更・file名変更によりbrowser上の保存領域が変わり、以前のStateが見えなくなる可能性があるため、移動・改名前に元の場所の設定画面で「JSONバックアップを保存」を実行する。新しい場所では設定画面でJSONを選び、検証結果を確認してから「確認して復元」を押す。取消・拒否・検証失敗では既存データを変更しない。

すでに移動・改名済みでbrowser上の保存が空に見えるときは、まず同じbrowser・同じprofileで、HTMLを元と同じfile URLから開けるかを確認する。元の場所の保存を確認できたら、そこで「JSONバックアップを保存」を行い、新しい場所へ明示復元する。元のURLで開けない、元の状態が読めない、既存のJSONバックアップがない場合は復元を保証しない。別の場所で初期化・上書きして解決したことにはしない。

設定画面の「この場所に引き継ぐ」は、旧共通データの初回引き継ぎの手順であり、移動・改名時の自動同期ではない。保存先の細かな契約は[FILE_STORAGE.md](docs/product/FILE_STORAGE.md)を参照する。

## 技術方針

- Vite
- TypeScript
- HTML / CSS
- Vanilla DOM API
- Vitest
- ESLint / Prettier
- 初期版はバックエンドなし
- 配布物はstandalone single HTML

## 設計正本

- [要件定義](docs/product/REQUIREMENTS.md)
- [全体設計](docs/product/ARCHITECTURE.md)
- [データモデル](docs/product/DATA_MODEL.md)
- [計算仕様](docs/product/CALCULATIONS.md)
- [制度ルール運用](docs/product/RULE_GOVERNANCE.md)
- [実装レビュー方針](docs/product/REVIEW_POLICY.md)
- [段階リリース計画](docs/product/DELIVERY_PLAN.md)
- [設計判断](docs/product/DECISIONS.md)

実装前に共通AI開発基盤を導入し、その後はTASK単位のbranch、candidate固定、テスト、実装レビューを経てmainへ反映します。
