---
schema: 1
id: TASK-183
title: "手取り自動算定の状態判定を説明文から分離する"
kind: fix
status: MERGED
mode: strict
risk: normal
owner: Claude Code（実装）
branch: work/TASK-183
touches_paths: ["src/domain/take-home-calculator.ts", "src/domain/take-home-social-reasons.ts", "Personal-Finance-Planner.html", "tests/task-183-take-home-result-reasons.test.ts", "docs/ai/tasks/TASK-183.md", "docs/ai/tasks/evidence/TASK-183-primary-audit.md"]
verification: PASS
runtime: PENDING
ci: PASS
next_action: "本番配備と配備後確認。開発PCはCloudflare未認証のため、ぴぴが配備する環境を手配する"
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

## 統合（2026-12-23 JST、開発PC）

- レビュー：上流の独立実装レビューは候補 `30b823222b21d1da1d6a4bc57c693393661712d1` で実害あり0件（依頼元からの連絡による記録）。
- CI：[Governance CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/51209912140) が同じSHAで全段合格（test:portable を含む）。
- 統合：PR #257 を Main `2c620732f86de3bb6419571d1946f0d54f22c157` に統合。統合コミットと候補のツリーは一致。統合直前の Main は基点 545ec2ee のまま。
- 配備前ゲート（統合後の Main）：typecheck・lint・format:check・test 1232件・test:rules 77件・verify:launcher・build:sync・統治検査が合格。

## 本番配備と配備後確認（未実施）

- 停止理由：開発PCには Cloudflare の認証と非公開の配備設定がない（2026-12-16 の読取確認と、今回の設定ファイル・環境変数の確認）。本番には何も操作していない。
- 再開地点：配備できる環境（TASK-175 はノートPCで配備）で Main `2c620732` 以降を取得し、`npm run build:sync` の `dist/sync` を非公開の配備設定で配備する。開発PCでのビルドは `index-DMAfbDxZ.js`・`index-BeNm92Dx.css`。戻し先は配備前に有効な Worker 版（TASK-175 の記録では `3d91610d-aecc-43cc-80fb-6d6f42093fae`）。
- 残る確認：旧版（TASK-175 の記録では `index-Cs9mqGfl.js`）から新版への切り替わり（再読み込みと、全て閉じて開き直し）、保存・復元の往復、手取り画面の状態表示。画面の文言と状態は旧版と同じため、画面だけでは判定方式の違いは見分けられない。方式は自動試験で確認済みで、画面では新版の読込と状態表示を確認する。
