---
schema: 1
id: TASK-190
title: "給与プランがない場合も手取り自動概算の年齢対象外を先に示す"
kind: fix
status: DONE
mode: strict
risk: normal
owner: Claude Code（実装・統合）
branch: review/TASK-190
touches_paths: ["src/domain/take-home-display-estimate.ts", "src/modules/take-home/take-home-guidance.ts", "src/modules/take-home/take-home-sync-layout.ts", "src/app/web/style.css", "Personal-Finance-Planner.html", "tests/task-173-take-home-layout.test.ts", "tools/test-take-home-layout-web.mjs", "docs/ai/tasks/TASK-190.md", "docs/ai/tasks/evidence/TASK-190-primary-audit.md"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: "Main統合・本番配備・配備後確認まで完了"
shared:
---

# TASK-190｜給与プランがない場合も手取り自動概算の年齢対象外を先に示す

[依頼原文](https://app.slack.com/archives/C0CMHLCHN8M/p1798015203110399)。組み込み対象は TASK-188 修正候補 `b967495c09ff8c0dc3eb502f00c471db1f1d2798` 相当の変更が反映された後の Main。DRAFTの記録基点は `dce6df27d3b00160fdbafcac1f240aec4735fa45`（現時点で188の該当変更なし）。実装基点ではない。Mainの統合SHAと同等差分（squashの場合を含む）を着手前に照合する。低優先度。次の手取り改修に相乗りする場合もTASK番号・受入・結果を区別する。

## 現行候補での確認
- [表示判定](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/b967495c09ff8c0dc3eb502f00c471db1f1d2798/src/domain/take-home-display-estimate.ts#L282-L291)は給与・手取りプランがなく年齢対象外なら入力例も金額も表示しない。[表示側](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/b967495c09ff8c0dc3eb502f00c471db1f1d2798/src/modules/take-home/take-home-view.ts#L1310-L1322)は給与不足を示す既存理由を使い、年齢の理由は伝えない。同期版の給与へのリンクの表示名は「給与計算へ」（訂正：起票時は単体HTML側の「給与計算で作成」と記していた）。
- [既存のブラウザー対照](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/b967495c09ff8c0dc3eb502f00c471db1f1d2798/tools/test-take-home-layout-web.mjs#L1105-L1131)は、対象外の金額・入力例・概算が出ないところまで。理由・順序・リンクは未検査。

## 変更と境界
- 同期版の手取り画面で、「有効な給与プランなし・正式な手取り結果なし・既存の年齢判定で自動概算の対象外」が重なったときだけ、金額の近くの既存案内領域で年齢を主理由として先に見せる。例「対象年に65歳以上となるため、自動概算の対象外です」。対象年と既存の年齢判定を再利用し、閲覧日時の満年齢で再判定しない。給与を作れば自動概算できるとは案内しない。
- 「給与計算へ」の表示名・遷移はそのまま。対象年の年齢条件を満たす人の給与不足理由と入力例は従来どおり。年齢不明を対象外扱いしない。非対応年、プラン無効・不整合の理由、正式な計算済み結果を上書きしない。
- 同期版の表示理由だけ。計算・年齢境界・金額・保存・家計連携・正式結果や単体HTMLの表示契約は変更しない。現行の表示用結果と正式コンテキストの分離を保つ。広いコピー整理は含めない。

## 受入
1. 合成の有効ルール年・65歳以上・手取り/給与ともなし：上部の年額と月平均は「未計算」、入力例・本人概算なし。年齢対象外が給料不足に先行する主理由として読める。「給与計算へ」は表示され、従来の給与画面へ遷移する。理由を検証する試験は親候補相当で失敗、新候補で成功する。
2. 同じ年度・64歳以下（既存年齢判定で対象内）・同じ給与なし：既存の給与不足理由、入力例、給与へのリンクを保持。年齢不明は年齢対象外を表示しない。該当する誕生日の境界は既存ルールの前後を比較する。
3. 非対応年の理由、支障のない正式結果、閲覧・案内による保存/送信0の既存対照を維持。隔離ブラウザーで既存 `tools/test-take-home-layout-web.mjs` の金額チェックに理由とリンクの検査を足す。正式端末は運航側が決定、合成データのみ。

読取：現Mainの AGENTS / PROJECT / BACKLOG / PLANNER_INTENT、共通 ai-dev-workflow `fb127f51a462c4909def38dc8fd7c11934dfea1f` の AGENTS / RULES。表示・試験のみなら重要領域の独立実装レビューは不要。通常の上流レビューで理由・順序・リンク・非保存を確認し、正式計算や保存まで変更が及ぶなら分離して要否を再判定する。設計確定・READY・本人GO・運航発注は別。今回は実装・PR・統合・配備なし。

[一次照合](evidence/TASK-190-primary-audit.md)

## 実装・レビュー・統合（2026-12-24 JST、開発PC）

上の「今回は実装・PR・統合・配備なし」は起票時点の範囲。その後の依頼で、実装、レビュー手配、Main統合、記録までの許可を順に受領した。適用・読取は ai-dev-workflow `fb127f51a462c4909def38dc8fd7c11934dfea1f` の AGENTS.md・RULES.md。

- 着手解釈：同期版で給与・手取りプランがなく、既存の年齢判定で対象外のとき、金額直下の案内で給与への導線より先に年齢の理由を出す。計算・年齢境界・金額・保存・家計連携・単体HTML・他の未計算理由・既存リンクは変えない。
- リンク名の訂正：同期版の表示は変更前から「給与計算へ」。依頼元の判断で現行表示を維持し、本票の名称だけを直した。[一次照合](evidence/TASK-190-primary-audit.md) は起票時の記録として原文のまま残す。
- 候補：`0e166c291bda9c3d3434ebf8e3474b5032aa9605`（基点 Main `c88cdf6866b72dd00167d23263829dd4226a2105`。TASK-188 の統合を確認済み）。表示は「2026年に65歳以上となるため、自動概算の対象外です」（年は対象年）と「給与計算へ」。
- 対照：変更前の実装に候補の試験を当てると、単体2件とブラウザー試験が失敗。生年月日 1962-01-01 は対象外、1962-01-02 は対象内。
- レビュー：実装に関わっていない新規セッション（主担当とサブ1つ）が、設計議論の履歴なしで受入条件・差分・検証結果を確認し、実害0件。かえる本人によるレビューは経路がなく実施していない。依頼元がこの代替を受け入れた。
- 統合：[PR #276](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/276) を Main `af2b9669b0c562f8cbb4df12898d71e995906cd0` に統合。競合なし。ツリーは候補と一致。
- 統合後の Main での検証（開発PCのホスト、合成データ）：build、typecheck、lint、format:check、test 1406件、verify:launcher、test:web（画面を出さない Edge）、統治検査（PowerShell 7）に合格。
- 未実施：本番配備と配備後確認、CI（依頼なし）、test:portable、VMでの確認、実機、本人試用。
- 別件候補（未対応）：「65歳以上」の年齢判定が表示用と案内用の処理に重複している。案内文の「65歳」は固定で、制度ルールの値から作っていない（現行値は65で一致）。

## 本番配備と配備後確認（2026-12-24 JST、ノートPC PCN-HN2402）

担当 Claude Code。開発PCは Cloudflare 未認証のため、認証と非公開の配備設定があるノートPCから配備した。依頼で本番配備・配備後確認・DONE 記録の許可を受領。適用・読取は ai-dev-workflow `fb127f51a462c4909def38dc8fd7c11934dfea1f` の AGENTS.md・RULES.md。上の「未実施」は統合時点のもの。

- 配備元：Main `ef648d8a4dbdb5a54c73c713dfb86501bb8dbd0d`（`af2b9669` との差は本票と一次照合の文書だけ）。稼働中だった TASK-188 の版からの製品変更は本票だけ。
- 配備前ゲート（Windows、Node 24）：typecheck、lint、format:check、test 1406件、test:rules 77件、verify:launcher、build:sync に合格。
- test:web（合成データ、画面を出さない Edge）：1回目は給与の保存応答待ち（`tools/test-web.mjs` 1079行）で時間切れ。同じ版の再実行は全段合格。旧版（`71ea55c0`）の対照も別の箇所（1288行）で時間切れになったが、新版の再実行と時間が重なっていた。間欠的な時間切れの原因は特定していない。
- 切り替わり（合成データ・合成サーバー、配備した配布物そのもの）：旧版 `index-DdQ5pCqH.js` から `index-CpdN0ESu.js` へ、再読み込み、Service Worker 更新、開き直しで切り替わった。65歳以上・給与プランなしで、旧版は「給与計算へ」だけ、新版は「2026年に65歳以上となるため、自動概算の対象外です」が先に出て「給与計算へ」が続く。年額は「未計算」、入力例なし。リンクは給与画面へ遷移。対象内（1962-01-02 生まれ）は従来どおり。閲覧と遷移の書込みは0件。
- 本番配備：Worker 版 `344ab952-5be2-417a-abc1-e1edd7451a90` を100%配備（11:41）。クライアントは `index-CpdN0ESu.js`・`index-CISrmP9o.css`。戻し先は `e39b4603-f37d-4ead-92b0-e087e3151f27`（TASK-188）。
- 本番の版の確認（認証済み Chrome、閲覧のみ）：Worker のログで、配備した上の2ファイル、状態の取得、Service Worker の更新を確認した。配備した版と本番が返した版は一致。書込み要求は0件。
- 配備前後で、バインディング、未認証アクセス（302）、D1 の版（20）と内容ハッシュは一致。
- 本番画面で行っていないこと：TASK-190 の表示そのものの確認。本番には有効な給与プランがあり、表示の条件に当たらない。実データを変えないため、表示の確認は上の合成データの結果による。画面の文言も、操作用ツールの不具合で読み取っていない。
- 未実施：CI（依頼なし）、test:portable、実機、本人試用。
