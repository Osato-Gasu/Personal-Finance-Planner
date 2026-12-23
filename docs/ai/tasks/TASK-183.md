---
id: TASK-183
title: "手取り自動算定の状態判定を説明文から分離する"
status: DRAFT
base: 545ec2eef1025fe22ef3152f6c8e3fc6d05c55b3
branch: design/TASK-183-type-take-home-result-reasons
---

# TASK-183｜手取り自動算定の状態判定を説明文から分離する

依頼原文: https://app.slack.com/archives/C0CMHLCHN8M/p1797984346084219
基準: 545ec2eef1025fe22ef3152f6c8e3fc6d05c55b3。ProjectのAGENTS・PROJECTと共通 ai-dev-workflow b03d4088c86ee4d37663db0b56e1723fe204de07 のAGENTS・RULESを参照。既存TASKの固定条件は変えない。

## 根拠と境界
`src/domain/take-home-calculator.ts:388–399,854–860` は文に「対象外」があるかで `unsupported` と `incomplete` を判定。現行文言で誤分類は確認していないが、説明文だけの変更で判定が変わることは固定ソースの述語で再現した。TASK-175の警告種別とは別に、結果状態の既存契約を守るための保守修正とする。
## 受入
- 結果の未対応／入力不足を理由種別で決める。既存の年齢3経路、入力不足（生年月日、都道府県、報酬、雇用保険賃金など）と複数理由時の優先順を先に表で固定。現行の状態・本文・表示順・誘導・金額・保存は変更しない。
- 対象外の説明を「算定できません」へ変更、入力不足の文に「対象外」を足す両対照で状態が変わらない。現行入力の対応表の赤緑と同期／単体版の回帰。警告の種類追加、計算拡張、表示改修は対象外。

正確さ：本番。試験は専用隔離環境・合成値のみ。コード・試験・配備・READY化はこの設計登録の対象外。実装GO・発注・追跡は運航側。
