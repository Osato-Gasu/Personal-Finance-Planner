---
schema: 1
id: TASK-111
title: "貯金シミュレーションの正規モデル・残高計算を実装する"
kind: feature
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-111
touches_paths: ["docs/ai/PRODUCT_IDENTITIES.yml","docs/product/**","src/domain/**","src/data/**","tests/**","Personal-Finance-Planner.html","docs/ai/tasks/TASK-111.md"]
verification: PASS
runtime: NOT_REQUIRED
ci: PASS
next_action: "user_trial：本人原表での照合・iPhone実機・通常入口・バッジ・本人試用は後確認"
shared:
---

# TASK-111｜貯金シミュレーションの正規モデル・残高計算を実装する

- 固定設計・許可・運用・端末と試験枠：[共通設計](../design/savings-and-web-20261213.md)。設計基点 `224dc6f27ee73492a2b8e093eee416fa81d2c8f0`、共通読取・適用版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60`。依存：[TASK-110](TASK-110.md) の統合成果。本記録は実装着手・発注ではない。
- 共通仕様の繰り返し／確定月別上書き／単発、停止、direct/breakdown、シナリオ1件を実装。計算関数は入力（開始時点・年月・警告値含む）だけで結果を生成し、ストレージ・時刻・外部通信へ依存しない。計算条件となるシナリオ設定は同期対象にし、再読込と別端末で同じ入力から同じ結果を得る。派生行は永続化しない。既存の家計試算や計算式は変えない。
- 合成の12月〜翌5月の手計算期待値で各行残高、最低日・月末・警告、同日2行、月末と閏年、月初残高、内訳連動、予定済みリビジョン、1か月上書き、停止、単発を照合。継続・改定・上書きを同時に含む組合せで再計算の同一性を確認。独立実装レビュー：要（円計算・順序・永続化する型、二重計上防止）。

## 着手記録

- Main 146fc3914702ab30c962cf48c2bcbe6636139c41 で入口、PROJECT、BACKLOG、枝・PR・稼働と固定設計を照合。108・109はDONE。110の停止判定は維持し、後継116の製品PR #175、記録PR #176統合・DONEで同期依存を充足。運航の着手GOにより担当セッションで実装、指定独立レビュー、作業枝push、PR・必須CI、合格後のMain統合と完了記録統合を行う。
- 適用版は上記のまま。最新読取 695ca726d07518c27cb5a9759599df3df69d489a の AGENTS.md・RULES.md は適用版と同内容。担当専用の登録領域にcheckout、tmp、evidenceを分離し、確認後は証拠を保全して専用作業木を撤収。初回1、自力修正1、支援5の上限を維持。独立レビューは計算、保存互換、二重計上を対象に必須。合成のみ。VMは空き確認後に使用し再起動・停止しない。画面は112、確定実績の解決・明示取込は113。実機と本人試用は後確認。
- 初回 40289f1e68a09a6d62b985fb82625e62065d5415 は対象38・全体1006合格、規約検査で製品文書のハッシュ不一致（終了1）。自力修正でモデル・計算の正本に記載し、製品文書更新に必須の照合表を対象へ明記して更新。製品コード・試験は不変。

## 統合結果

- 候補2/7、支援0/5。最終候補 31b3294be60bfa2386fc4fb6894c0c3dcd6d1749 のまま[製品PR #177](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/177)をMainに統合。統合SHA ac892b77d8ce4850da29fbacf614749b5b0ebca3。候補と統合版のtreeは 665379ca3017c421f5e90fc29484596d3c25698e で一致。統合前の共通規定再読取版は上記と同一。
- 合成の12月から翌5月までの行別残高と月次集計、改定・停止・月別優先・単発、同日順序、暦月末、内訳合計、入力だけの保存・同期再現を確認。新規27件を含む対象38件、全体1006件、制度77件、NISA68件、iDeCo86件、概要28件、型・静的検査・整形・単一HTML鮮度・差分・規約の12検査は各終了0。
- Windows VMは資材作成時に存在しない public ディレクトリ指定でtar終了1。実際のアーカイブ一覧と転送ハッシュ、展開後の試験入力・実行環境175ファイルのハッシュ一致を確認して使用。対象38件、全体1006件、Edgeの単一HTML試験が各終了0。実行時通信、コンソール・画面エラー各0。
- 独立レビューは codex exec、GPT-6.3 Astra／Medium、読み取り専用、ephemeral で終了0、必須0件、任意0件。[必須CI 49119908547](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49119908547) は同じ候補で成功。単一HTMLブラウザー試験を含む29ステップ成功、TASK-001専用の1ステップは対象外、失敗0。
- 統合後の対象38件、全体1006件、単一HTML鮮度、差分検査は各終了0。配布HTMLと再生成物のSHA-256はいずれも 81CAB63FD1361B192BAE3D851CADA4703614239CD1C6A0E2D1B2A7B19F9FAE5E。本票のみの完了記録では製品判定を再利用。計算エンジンの実機確認は不要。本人原表との照合・iPhone・通常入口・バッジ・本人試用は user_trial: PENDING。実データ移行・配備なし。

候補SHA別 evidence の SHA-256

- results.txt F0DAFB6F10143B83F320847077AD441A5E6A88AED3DBEDF6B7D17DF12EE4C62C
- vm-results.log 445E124123F662278CA3B0EED626B4A453F19CCA63417B37DD34D25DC000B0EC
- review.txt 1FA52A70D4E1D18120F72AF66333C4CE98B9EF2D7002BC07347FD7F9B1E8B73B
- ci-completed.json 4B5390658B027DB22396304655C348A2819D2645C1FD25A05D6C7B96CB9BCEC8
- post-results.log B1C0F05601C3DE446E6504A45E768C91189121E726CABE6CBC3E3D2EA0CEF694
