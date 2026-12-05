---
schema: 1
id: TASK-053
title: 手取り詳細計算設定の入力時に折りたたみを維持
kind: fix
status: DONE
mode: direct
risk: normal
owner:
branch: work/TASK-053
touches_paths: ["src/app/app.ts","src/modules/take-home/take-home-view.ts","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-053.md"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: なし
shared:
---

# TASK-053｜手取り詳細計算設定の入力時に折りたたみを維持

- 基準 Main `01dc8b4803639e1cc1551c073cc356af865a95fd`。共通の適用版と着手時の読取版は `0b6670756bfbd4c912e4430efc0592bb45a0dca1` の `AGENTS.md` と `RULES.md`。
- 初回実装は進行役手配の Windows T3 セッション。専用の checkout・tmp・evidence をプロジェクトの登録作業領域に分離。本人の指示により本修正・作業枝への push・合格後の Main 統合を許可。DEV-03 を適用し、端末の通常データは使わない。
- 独立実装レビュー不要。変更は同一画面の手取り詳細の一時的な DOM 開閉状態だけで、計算・保存ロジック・保存形式・起動構成には触れない。単一 HTML はそのソース変更による生成物。影響が広がれば再判定する。

## 再現と原因

保存済みの 2026 年計算プランを用意し、手取り計算で「詳細計算設定（保存済みの値・例外設定）」を開く。「年間課税給与（賞与を含む）」を 3,200,000 円へ変更して確定する。基準 Main の実 renderer・Store と模擬 DOM の合成再現では、保存 1 回・保存値 3,200,000 円・要素置換あり・`open` が true → false。画面全体の差し替え時に新しい details が作られ、旧要素の開閉状態が引き継がれない。

## 受入条件

- 同じ手取り画面の再描画では、入力の確定後も対象プランの詳細設定が開いたまま。手動開閉、初期表示で閉じること、設定保存と再読込は従来どおり。
- 他の折りたたみ、給与連携、計算・家計連携の既存動作に後退なし。既存の全自動テストと、生成した単一 HTML の Windows `file://` 回帰試験を通す。


## 候補の試験結果

- Node.js 24.20.0。既存 package scripts と同じ CLI と引数で型検査、lint、整形、全体テスト 30 ファイル 631 件、ビルド、launcher 鮮度確認、差分検査に合格。
- Windows Edge 158.0.4370.45 の隔離 file:// 試験は終了 0。月額課税給与の変更後に保存値と開状態を確認、住民税の手入力切替と金額更新でも開状態を維持。手動開閉、再読込後の初期閉、給与計算の別の折りたたみ、給与・家計連携、バックアップ・復元も合格。実行時通信・console error・page error は各 0。
- 第1回の Edge 試験は、給与連携から作る合成プランが月額入力なのにテストが年額欄を探したため未判定。試験対象を月額欄に合わせ、製品コードを変えずに再実行して合格。
- 生成 HTML は 358,573 bytes、SHA-256 `06384f22d1fc04e487ef42421feafc11fdfe7d4b0dd826dd5811f378fe0f76a9`。GitHub 手動 CI は未実施。


## 統合と統合後確認

- [実装 PR #53](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/53) を通常のマージコミットで Main に統合。統合 SHA `b51c4e9ff9e75903bc25faa05581344aa004961f`、試験済みヘッド `0d6c30712ca1e4cc93b52148be51cd351752406f`。統合 tree `e7416c41a336e29325d9caeff0c4212f180bf6e3` は候補と完全一致。
- 専用 checkout で統合 SHA を取得し直し、全体試験 30 ファイル 631 件、再ビルド、launcher 鮮度確認に合格。単一 HTML は候補と同じ SHA-256。Edge の試験証拠は tree が一致する候補のものを使用。自宅 PC への配置・起動は別セッションの担当範囲で、この試験には含まない。
