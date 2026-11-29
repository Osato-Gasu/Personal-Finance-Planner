# TASK-037 実装・統合結果

## 対象と反映

- 基準Main `1c6ade29e6ac0dec35ac4f309ae2de64badc88b4`、採用設計 `f96c4d405269977305130053fc7afbef83941517`、共通参照 `02ea87a2ebfe6aab812b0ed8c5593dcca4e7af5f`。
- 最終検証候補 `1a1b27f9aa3f3998b0d717c1bcac08572cc310cb`、tree `d05d983fc44325a54d3aaeac8b5690ddba3fcdc1`。[通常PR #26](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/26)でMainに統合（`17be2c82301c8a0b95a791c71f440a8792ef89c5`）。基準と候補が順に親で、候補と統合のtreeは一致。
- TASK-036の失敗候補 `a2ebae52f73045ff8bb701ed013fa1e1d796ad18` と `local/TASK-036` の記録 `af1d9c38c17bcb566242bdca4d75b10350d64a1f` は参照のみ。旧試験・記録・BLOCKED判定を変更しない。

## 検査と独立レビュー

| 検査 | 試験済み最終候補の結果 |
| --- | --- |
| Node.js 24.19.0、同一lockfileの `npm ci --offline --no-audit`、typecheck・lint・format:check | PASS |
| `npm test`、個別rules／NISA／iDeCo／overview | 28ファイル610件、個別69／68／86／28件すべてPASS |
| `npm run verify:launcher`、`git diff --check`、統制バリデータ（PowerShell 7／5.1） | PASS（ランチャー322314 bytes） |
| Windowsの `npm run test:portable`、Edge 158.0.4370.45／Chrome 158.0.8127.38をそれぞれ固定 | 両方PASS。既存ケースとA/Bの独立、移行あり／なし、明示確認・取消、成功後の再読込、異なる宛先からの同時／再実行、実容量不足、待機中に閉じた場合、ルート競合を検査。外部リクエスト・console error・page errorは各0。 |

- 第1回は **CHANGES_REQUESTED**（`7563968c6acb94d76b81c65ef7f9fd2d78847732`、tree `6054d4a22e4b062eda0289b24fae83dd8cc71b9a`）。書込ロックの待機中に往復した画面のURLと表示が食い違うことを指摘。Edgeで再現し、最新ルートをロック内で再判定する修正と実際の待ち順序の回帰を追加した。詳細は[TASK記録](../../tasks/TASK-037.md)。
- 第2回は **APPROVED**。進行・設計・実装と独立した読み取り専用の担当が最終候補SHAと自動試験証拠を照合し、修正された競合、パス分離、旧キー保全、明示移行、自動退避の復元検証、中断・失敗・競合時の不変、実ファイルでのJSON互換性に必須指摘なし。別担当は試験を再起動していない。

## 委任された画面とJSONの実操作

依頼者の追加指示を受け、本TASKに限って本人向けの画面・JSON実操作を代行した。本人の実施とは記録せず、正式自動試験も別に維持した。使い捨てWindows Edge（158.0.4370.45）の同一プロファイルで候補HTMLを別パスA/Bから起動し、合成v1のみを利用。確認画面で現在の引継ぎ先を目視し、Bの取消で保存不変、Aだけの引継ぎ、両方の再読込後に確認が出ないこと、Bの分離を確認した。

Aの画面から実際に保存したJSONをBで選択し、プレビューを目視。取消と再読込後にBの既存データが不変、再選択し明示復元した後だけBで反映、再読込後も一致し、A・旧v1・引継ぎ記録は不変。自動退避の取り出しも実ダウンロードし、Bの既存復元経路でプレビュー・取消した。外部通信／page errorは0。Edge自身の内部ダウンロード表示リクエストはアプリ外として別集計。実データ・実プロファイル未使用。

| 実ファイルSHA-256（合成データ） | 通常バックアップ | 自動退避 |
| --- | --- | --- |
| 試験済み候補・正式Edge | `71de3cd44a52ba5a19f29ab0476c22003d214be6c5e528d8bf72bca354c91cdd` | `c9a53fa4f10e50fb8ca565f39c5aae6fe22b7c8e5d5998c8b27642770d195f8f` |
| 試験済み候補・正式Chrome | `37517f7183cd6c7604cfd7b4a68bc453d254c864e5aac679ed6ce67fc982f363` | `439d193372d5bc811a68bfe860bc59d2e43e35478096541c59f6b456585afea3` |
| 試験済み候補・委任実操作Edge | `5a6948de825734c02b959ff0f9237b5a8b6ce0cca116bbaeefbf9c1a355e6b32` | `cd928c196f86ead573f65e3afe82de7f8ff8582345d0538cc42535400936c935` |
| 統合後Main・正式Edge | `9dc33d971a85852023d57388cb0319bafe621542cc42bdb23c684e8d840ed928` | `76fd3d04e2872c4719170fceec7d490358435e5a3a8bccc92f46b696aae9308b` |
| 統合後Main・正式Chrome | `b6f46920fc654c82564132b3fcd9856510a05ccd2cf67517c6dbd3145c89b3a2` | `68347e234a0ccb9466900a92ae8c0bc8d7f0922ad840b031ad7392a623aacf0b` |

## 統合後と残る範囲

- 正確な統合SHA `17be2c82301c8a0b95a791c71f440a8792ef89c5` を専用領域でcheckoutし、`npm run verify:launcher` とWindows Edge／Chromeそれぞれの `npm run test:portable` がPASS。既存も追加ケースも完走し、外部リクエスト・console error・page errorは各0、追跡差分なし。
- 実データ・実プロファイル、他のブラウザーや別名パス、公開・CI dispatchは未実施。依存、CI定義、計算、凍結済み資料、旧TASKは不変。別名パスを物理的に同一とみなさないこと、旧版と自動同期しないことは[仕様追補](../../../product/FILE_STORAGE.md)のとおり。
- [方式の比較と選定理由](DESIGN.md)、[実装方式と検証項目](IMPLEMENTATION.md)を保持。隔離試験と委任操作で生成したブラウザー・一時HTML・合成JSONは終了時に破棄した。完了記録の文書のみを通常PRで反映し、その後専用worktreeを取り除く。Mainを直接pushしたり、既存の作業領域を変更したりしない。
