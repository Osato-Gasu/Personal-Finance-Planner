---
schema: 1
id: TASK-182
title: "端末保存の再読込で既存競合を最新値から再評価する"
kind: fix
status: REVIEW
mode: strict
risk: normal
owner: Claude Code（実装）
branch: work/TASK-182
touches_paths: ["src/app/web/local-first/controller.ts", "src/app/web/local-first/types.ts", "src/app/web/sync.ts", "tests/local-first-controller.test.ts", "tools/test-web.mjs", "docs/ai/tasks/TASK-182.md", "docs/ai/tasks/evidence/TASK-182-primary-audit.md"]
verification: SELF_ONLY
runtime: PENDING
ci: PENDING_REMOTE_CI
next_action: "上流の独立実装レビュー。合格の連絡後にPR・CI・Main統合・配備"
shared:
---

# TASK-182｜端末保存の再読込で既存競合を最新値から再評価する

依頼原文: https://app.slack.com/archives/C0CMHLCHN8M/p1797984300880419
基準: 545ec2eef1025fe22ef3152f6c8e3fc6d05c55b3。ProjectのAGENTS・PROJECTと共通 ai-dev-workflow b03d4088c86ee4d37663db0b56e1723fe204de07 のAGENTS・RULESを参照。既存TASKの固定条件は変えない。

## 原因
`src/app/web/local-first/controller.ts:636–655,811–840` は保存済みの既存競合を新規競合の引数に渡すため、同じパスの最新ローカル値を取り直さず、既存のサーバー側候補も衝突時に上書きし得る。

## 受入
- 保存済み競合を既存扱いで再評価し、最新の適用済み基点・ローカル値・遠隔値と由来を保存・画面へ同じ内容で渡す。値がそろった場合だけ解消、実際の相違は隠さない。端末間の競合→サーバー競合の三候補保護を崩さず、同じパスをキーに無条件上書きしない。
- 合成2タブ。以下では同じパスで、Bの「最終端末保存値」をマージの基点、Bの「現在値」を未保存編集、Aからの「読込値」を端末間の相手値、40万円をサーバー値とする。二つの初期状態を別試験とし、同じ「基点30万円」の一言でまとめない。
  - **A：Bの最終端末保存値35万円／現在値36万円／読込値35万円／サーバー40万円。** Aの読込値はBの最終保存値と同じなので新規の端末間対立はない。再読込後に既存サーバー競合を**36万対40万**として更新・保存する。「この端末」は36万、サーバーは40万。
  - **B：Bの最終端末保存値30万円／現在値36万円／読込値35万円／サーバー40万円。** 最初は**36万対35万の端末間競合**。両選択を別々に試し、選んだ値**36万または35万 対40万**を次のサーバー競合として表示・保存する。35万円を端末間の選択前に落とさない。
  - 共通：未決の自動送信0、競合と由来を再起動後も保持、双方が同値になった対照あり。同パスに候補が残る場合は一括消去しない。未保存編集がない対照（controller.ts:873–896）では、保存済み端末間候補をそのまま採用し、正本値で書き換えない。
- 根拠：controller.ts:816–840,873–896、merge-3way.ts:101–135、local-first-controller.test.ts:1478–1486,1539–1555。複数タブ一般の排他（TASK-172）、再送（174）、確定基準不一致（178）は別。独立実装レビュー必須。

### 競合選択と見えていた候補の対応
同じパス・同じ金額の組でも、再評価で由来や基点・世代が変わった候補を旧画面の選択で解決できないようにする。旧選択は無効と明示し、新しい表示で選び直せること、候補・未送信編集と現在の世代を維持し、旧選択起因の送信0を確認する。既存の三候補を一括消去しない。

## 独立設計レビューの反映
[差し戻し](https://app.slack.com/archives/C0CMHLCHN8M/p1797985186426089)：M1の二つの開始基点を別試験として反映。M2の旧選択と候補由来・版の保護は変更しない。任意の未保存編集なし対照も採用。DRAFTのまま再レビューへ。

正確さ：本番。試験は専用隔離環境・合成値のみ。コード・試験・配備・READY化はこの設計登録の対象外。実装GO・発注・追跡は運航側。

## 実装記録（work/TASK-182）

- 固定設計 `744ed9a3566c9d8f366bb114a5b9e538bbf203b0`、基点 `545ec2eef1025fe22ef3152f6c8e3fc6d05c55b3`。上の本文は変えていない。READY確定は発注の指示による（front matterの表示は固定設計のまま）。
- 共通規定 `ai-dev-workflow` `b03d4088c86ee4d37663db0b56e1723fe204de07` の `AGENTS.md`・`RULES.md`（読取は実装後・候補固定前）。
- 実装: 再読込は保存済み競合を既存として再評価する。端末間の未解決候補はサーバー候補で置き換えない。旧画面の選択は由来・基点・金額・世代が一致しなければ何も変えず、画面に無効と示す。
- 端末間候補がサーバー候補に重なる場合、端末間候補の基点は変えず、サーバー候補を `heldServer` として別に保持する。選択後は、サーバー値が基点と同じでも、選んだ値と違えば確認する。
- 上流レビュー: 候補 `dd2442ed` は不合格（回帰1件）。同候補は上記の場合に端末間候補の基点をサーバー候補の旧基点へ置き換えており、サーバーがその旧値へ戻ると再確認なしで送信していた。上の2行はその修正（今回1回の修正枠）。
- 修正後の確認（Windows、Node 24）: 対照試験は Main `545ec2ee` で再確認あり、`dd2442ed` で再確認なし・送信1件、修正後で再確認あり・送信0件。typecheck・lint・format:check・`npm test`（1224件）・test:rules／nisa／ideco／overview・verify:launcher・test:web が合格。`test:portable` は未実施。修正後の独立レビューは未実施。
- 統治検査の訂正: `tools/validate-ai-governance.ps1` と `tools/test-governance-contract.ps1` は、この記録の front matter の項目不足・未認識項目により `dd2442ed` でも修正後でも失敗する（Main `545ec2ee` は合格）。下の行の「governance検査と契約試験が合格」は再現しない。front matter は固定設計のままで未修正。
- `dd2442ed` 時点の確認（Windows、Node 24）: typecheck・lint・format:check・`npm test`（1218件）・test:rules／nisa／ideco／overview・verify:launcher・test:web・`git diff --check`・governance検査と契約試験が合格。`test:portable` はCIで確認する（未実施）。
- 独立実装レビューは未実施。PR・Main統合・配備は未実施。
