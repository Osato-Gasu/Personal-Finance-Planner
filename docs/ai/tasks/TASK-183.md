---
schema: 1
id: TASK-183
title: "手取り自動算定の状態判定を説明文から分離する"
kind: fix
status: REVIEW
mode: strict
risk: normal
owner: Claude Code（実装）
branch: work/TASK-183
touches_paths: ["src/domain/take-home-calculator.ts", "src/domain/take-home-social-reasons.ts", "Personal-Finance-Planner.html", "tests/task-183-take-home-result-reasons.test.ts", "docs/ai/tasks/TASK-183.md", "docs/ai/tasks/evidence/TASK-183-primary-audit.md"]
verification: SELF_ONLY
runtime: PENDING
ci: PENDING_REMOTE_CI
next_action: "ぴぴが手配する独立実装レビュー。合格後、指示を受けてPR・統合・配備"
shared:
---

# TASK-183｜手取り自動算定の状態判定を説明文から分離する

依頼原文: https://app.slack.com/archives/C0CMHLCHN8M/p1797984346084219
基準: 545ec2eef1025fe22ef3152f6c8e3fc6d05c55b3。ProjectのAGENTS・PROJECTと共通 ai-dev-workflow b03d4088c86ee4d37663db0b56e1723fe204de07 のAGENTS・RULESを参照。既存TASKの固定条件は変えない。

## 根拠と境界
`src/domain/take-home-calculator.ts:388–399,854–860` は文に「対象外」があるかで `unsupported` と `incomplete` を判定。現行文言で誤分類は確認していないが、説明文だけの変更で判定が変わることは固定ソースの述語で再現した。TASK-175の警告種別とは別に、結果状態の既存契約を守るための保守修正とする。
## 受入
- 結果の未対応／入力不足を理由種別で決める。既存の年齢3経路、入力不足（生年月日、都道府県、報酬、雇用保険賃金など）と複数理由時の優先順を先に表で固定。現行の状態・本文・表示順・誘導・金額・保存は変更しない。
- 対象外の説明を「算定できません」へ変更、入力不足の文に「対象外」を足す両対照で状態が変わらない。現行入力の対応表の赤緑と同期／単体版の回帰。警告の種類追加、計算拡張、表示改修は対象外。

### 対応表に含める正負対照
- 勤務先都道府県が空で年齢も対象外なら、固定Mainの順序どおり都道府県不足を最初に返し `incomplete`。ほかの必須入力を満たし都道府県だけを補うと、年齢理由の `unsupported` に切り替わる（calculator.ts:370–399）。
- 年齢・県などの前提を満たしたケースで報酬月額の非正値、標準報酬月額の直接入力値の公式等級不一致は、別理由の `incomplete`（同:410–420）。理由の表示文を変えても分類・優先順位は不変。

## 独立設計レビュー合格
[結果とREADY化の承認](https://app.slack.com/archives/C0CMHLCHN8M/p1797985186426089)：Astra／Medium、対象設計 `f1312629acdb861fc60a268c46ec80c2d9c67c03` と Main `545ec2ee` の実コード照合、必須0件。任意1件は現行動作の対照を明記する形で採用。金額、表示、認可、保存および既存優先順の変更は含まない。READYは設計のみ。実装発注・試験・PR・配備は未実施。

正確さ：本番。試験は専用隔離環境・合成値のみ。コード・試験・配備はこの設計登録の対象外。実装GO・発注・追跡は運航側。

## 実装記録

適用: ai-dev-workflow `b03d4088c86ee4d37663db0b56e1723fe204de07` の `AGENTS.md`・`RULES.md`。作業枝 `work/TASK-183`（設計 `a7219f5be1692149726486d6204a8d50271ae1a9` から）。許可は実装と作業枝への push まで。PR・統合・配備は未指示。

着手解釈: 自動社会保険を算定できないときの状態を、本文の「対象外」の有無ではなく理由ごとの定義で決める。計算式・制度条件・保存形式・本文・金額・表示順は変えない。合格は、変更前のコードで固定した理由と優先順の対応表が変更後も一致し、本文を言い換えても状態が変わらないこと。

見出し欄は、統治検査（`tools/validate-ai-governance.ps1`）が設計SHAの時点で失敗したため、現行の形式に合わせた（`base` は本文の「基準」に記載済み）。上の設計本文は変えていない。

理由ごとの状態は `src/domain/take-home-social-reasons.ts` で決める。未対応は年齢の3経路、入力不足は都道府県・生年月日・報酬の未入力・報酬が正でない・公式等級不一致・雇用保険賃金の未入力と一部未入力。理由と優先順の対応表は `tests/task-183-take-home-result-reasons.test.ts`。
