---
schema: 1
id: TASK-096
title: "バックアップ通知で存在しない基準日を翌月として扱わない"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-096
touches_paths: ["src/domain/backup.ts", "tests/backup.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-096.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：ノートPC・開発PCの通常バッジと本人試用を後確認"
shared:
---

# TASK-096｜通知基準日の暦日検証

- Main c8b81cc4cb2f9c3b0f4281ca73a875d3bc90f5ef の入口・PROJECT・BACKLOG・作業枝・PR・稼働を照合。停止対象を除く73件でREADYなし。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md と RULES.md。
- 着手解釈：設定と総合画面で共有する通知判定の入口で、実在しない日を既存の基準日エラーにする。総合画面の基準日と同じ西暦0001〜9999の実在日を受け付ける。通知間隔・停止期限・保存形式・復元は維持する。合成データで未出力時に2026-02-29と2026-04-31を渡すと、現行コードは翌月に正規化して通知ありを返した（repro.txt）。画面からの不正日入力を前提としない関数単位の不具合。平年・短月・無効形式・有効な閏日と既存の通知境界を確認する。
- 進行役の一貫対応依頼で担当セッション方式。当担当 GPT-6.3 Astra／Medium が実装・自動試験、作業枝と記録枝のpush、PR・CI起動、合格後の両Main統合を担当。初回1/7、自力修正未使用。共通判定のため試験済みSHAの全差分と証拠を別の読み取り専用 Codex GPT-6.3 Astra／Medium（ephemeral）で独立レビュー。対象・全体・必須検査・必須指摘0件・CI成功を確認する。
- ノートPCでMain管理。登録済みDevelopment内のGit実体・空きとwork専用checkout・tmp・cache・evidenceを確認。合成データのみ。自宅PC不使用、実データ操作なし。進行役の決定によりバッジの未確認分（ノートPC・開発PC）はuser_trialで後確認する。

## 統合と確認結果

- 初回候補 2a655cfd983e634e6fd7bb174b6c5e9a0e02dbbf（1/7、当担当 GPT-6.3 Astra／Medium）合格。自力修正・支援未使用。試験・レビュー・統合前に照合した共通 AGENTS.md／RULES.md は適用版と同一。実装・検証から作業枝と記録枝のpush・PR・Main統合まで進行役の一貫対応指示に従った。
- 修正前の単体試験は15件中3件失敗（終了1、red2.log）。修正後は対象3ファイル51件・全体43ファイル918件、型、lint、書式、launcher鮮度、差分、ガバナンス検査すべて終了0。Windowsの隔離Edgeでポータブル試験6画面も終了0、実行時通信・画面エラーなし。証拠はresults.txt、target.log、full.log、portable.log。
- codex exec による独立レビュー（GPT-6.3 Astra／Medium、read-only、ephemeral）は全4ファイルと試験証拠を確認し必須0件、任意0件、終了0（review.md）。[候補SHA指定の手動CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49036382563) 成功、終了0。[製品PR #141](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/141) を ca0b21fd327f7111b02e29257c38df4f33ee0f3e でMain統合。候補と統合版のGit tree一致。統合版でも対象51件、全体918件、launcher鮮度がすべて終了0。
- ノートPCの専用配置で未push時の補助確認は初期設定で停止。空の合成領域に合わせて試験側の初期化を新規作成に直し、作業枝再取得版とMain版を隔離Edgeで直接起動。2月22日に通知を停止すると28日は非表示、閏日の29日は再表示。両方とも終了0（latest.log、main.log）。HTML SHA-256 は 91DD28AF069B229FC58A16932EBA2566109CF8FD86EDB15A8960362725915346。
- 後確認TODO（user_trial）：ノートPCの通常バッジからの起動と代表操作、開発PCの接続確認後の各バッジ起動と代表操作、本人試用。未push段階の補助確認は未完了として残す。隔離起動を本人試用には含めない。自宅PCは不使用、実データ移行なし。
