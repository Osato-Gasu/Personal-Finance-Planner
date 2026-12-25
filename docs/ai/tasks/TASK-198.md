---
schema: 1
id: TASK-198
title: "送信者ロック試験を別プロセスの時刻比較から因果順序の判定に直す"
kind: fix
status: READY
mode: standard
risk: medium
branch: design/TASK-198-causal-sender-lock-test
touches_paths: ["docs/ai/tasks/TASK-198.md","docs/ai/tasks/evidence/TASK-198-primary-audit.md","tools/test-operation-gates-web.mjs","tests/operation-gates-browser.ts"]
verification: PENDING
runtime: PENDING
ci: PENDING
---

# TASK-198｜送信者ロック試験を別プロセスの時刻比較から因果順序の判定に直す

## 背景・優先度
- **最優先。** TASK-172の統合時CI例外の条件として先に起票する（[要望原文](https://app.slack.com/archives/C0CMHLCHN8M/p1798138452713559)、[Gemini照会](https://gemini.google.com/app/5cdf3170c6efc957)、ぴぴ採用）。本票は例外を拡大せず、TASK-172の統合・CI結果を変更しない。起票時点のPR #290は未統合。
- TASK-196の既存テスト `tools/test-operation-gates-web.mjs:1802–1815` の `sent with the lock` が、Node側のPOST受信とブラウザー側の取得を別プロセス時計で比較する。[TASK-172 PR #290](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/290) の [CI run 51617806811](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/51617806811) と [run 51637934612](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/51637934612) では、POSTが記録上5〜11ms先に見えてそこで失敗したと票に記録。TASK-197の[初回CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/51619603598/job/159551873220) も取得2006ms・受信2000ms、POSTと確定は各1と記録。同じSHAの[再実行](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/51619603598/job/159572546115) は緑。再実行が通ったことや件数だけをロックの証明にしない。
- 基点は起票時 Main `a16a75cbb6c9e21e355a8cdd2dfdef54e9b81b5b`。Project `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md`、関連票、作業枝、PRを読み取り照合。共通規定はリモート main `Osato-Gasu/ai-dev-workflow@fb127f51a462c4909def38dc8fd7c11934dfea1f` の `AGENTS.md`・`RULES.md` を読取、新規TASKに直接適用する。既存票・適用版・判定は変更しない。

## 対象・受入
1. **順序で判定。** Aが実際の送信者ロックを保持し、未送信操作を永続化した状態で、Bの取得失敗を2回観測。Aの保持中はPOST・確定0、Aが実際に解放するまでBに取得成功を与えない。追加編集・再読込・解除通知なしでBが実Web Locksを取得し、その同じ取得コールバックの保有期間内に同じ永続操作IDのPOSTを開始することを、実際の非nullの排他取得に結び付いたテスト側の識別と送出時の観測で立証する。タブ・ロック名・取得インスタンス・操作IDを対応させる。観測がコールバックの寿命や送出の順序を延ばして成立させない。解放検知の通知が届く順を取得順・送信順の代理にしない。取得コールバック、送出開始、合成サーバー受信・確定は別観測とし、同じタブ・取得・操作IDを対応づける。取得済みという共有フラグ、遅れて届くサーバー受信や応答の時点での保有照会だけでは証明としない。送出開始時に取得済みなら、サーバーの受信が解放後でも順序違反とはしない。
2. **判定力の対照。** 他の前提を同じにし、`−5／−6／−11ms` の時計のずれだけを注入／再生し、旧式の比較だけが赤、正しい保有関係を持つ新判定は緑。ロックなし・別タブ／取得に紐づくPOST・自分の解放後のPOST・Aの実保持中の早出しをそれぞれ負にする。欠落・重複・別ID・確定0/重複も従来どおり赤。実ブラウザーの正対照と観測器そのものの負対照を区別し、時間待ちを長くするだけ、時刻の許容誤差追加だけ、判定削除、合格までの再試行は禁止。
3. **既存の保護を維持。** 失敗から次の取得要求まで500ms以上、初回不成立→2回目不成立と解放観測→POST受信・確定の各5秒枠、追加なしを確認する後続5秒窓、2回の競合からの自動再開、未送信内容・操作ID、送出と確定各1、停止・破棄・別タブ確定時の非送出、複数待機、収束後の追加送信なしを弱めない。時間の長さが受入に必要な箇所に限り、端点を明示して同じ単調時計の領域で計測する。既存の5秒の観測始点（Aの解放を観測した点）を遅れて届く中継通知の受取時刻に置き換えない。必要精度で観測できなければ未確認として扱う。時刻を因果順序に使わない。元票の間隔・上限や測定対象を変更しない。対象ケースの赤→緑と負対照、TASK-196・197関連回帰、正確な候補SHAで元のCI経路（`test:portable`）の実行結果を記録。未実施は別記する。
4. **範囲。** `tools/test-operation-gates-web.mjs` と必要な場合の `tests/operation-gates-browser.ts`、`docs/ai/tasks/TASK-198.md` と `docs/ai/tasks/evidence/TASK-198-primary-audit.md` のみ。製品のロック、再予約、通信、保存、CI無効化は対象外。製品変更が不可避と分かった場合は理由・代替の検討・変更範囲を票に出し、本人判断と別の許可を得るまで変更しない。本票で本番配備やTASK-195の未説明②③の扱いは変えない。

## 登録・引き渡し
[一次監査と根拠](evidence/TASK-198-primary-audit.md)。一次監査の未解消0件を確認し、製品コードを対象外とする試験変更に限定して、本人の判断により独立設計レビューは省略し READY とする。判定器の変更のため、実装候補のテスト境界・負対照に絞った独立読み取りレビューは維持する。隔離ブラウザー・合成サーバー、Project指定のCIを使用。端末と正式ゲートは運航が確認する。実装・送出・push・PR・統合・配備の許可は別で、本人GOは運航側。

## READY の記録
- 対象 DRAFT：`9a1f87494835d09a555914f6deabbd6c79f5e95e`。試験コードのみ（製品コードは対象外）。一次監査の未解消0件。[本人の判断](https://app.slack.com/archives/C0CMHLCHN8M/p1798173901479659)により独立設計レビューは実施せず READY とする。受入条件・作業範囲は変更せず、実装・調査・発注・配備の実施はこの更新に含めない。
