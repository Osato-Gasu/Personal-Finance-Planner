---
schema: 1
id: TASK-073
title: "手取りの社会保険モードの組合せを検証する"
kind: fix
status: MERGED
mode: strict
risk: high
branch: work/TASK-073
touches_paths: ["src/app/app.ts","src/app/store.ts","src/data/month-end-storage.ts","src/data/portable-storage.ts","src/data/storage-repository.ts","src/domain/take-home-plan.ts","src/domain/take-home-calculator.ts","src/domain/take-home-current-context.ts","src/domain/take-home-linked-calculator.ts","src/domain/state.ts","src/domain/migration.ts","src/modules/take-home/*","docs/product/CALCULATIONS.md","tests/*","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-073.md"]
verification: PASS
runtime: PASS
ci: NOT_REQUESTED
next_action: "開発PCの統合後 Main 確認の記録を照合"
---

# TASK-073｜手取りの社会保険モードの組合せを検証する

基点 `3fcdeaef867e30e20588d57ab1650ef98e25399f`、共通最新読取 `540798c9a37a3f90b84d4185ff47b8e04d1cde0e`。 [全体裁定（確定コミット）](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/e39c0e6860a4a114023ba33c9be33668948d9ac0/docs/ai/drafts/remaining-findings-20261209.md)。確定裁定時点では未着手。実データを読み書きしない。合成試験を隔離領域で行い、`npm test`、`npm run lint`、`npm run build`、Project正規の `merge_check` と Windows Edge の `npm run test:portable` を同じ候補証拠に紐付ける。生成HTMLは正規ビルドから同期。実機はノートPCの許可済み隔離入口と開発PCの専用 Edge スロットを使用する（運航確認）。未push候補の単一HTMLは運航の一時受け口へ渡し、開発PCで同一の成果物・保存先・代表操作を確認してから push する。設計担当は発注しない。独立検証・レビューは固定する着手経路に記録する。正規引継ぎで担当・方式の変更可。

**独立実装レビュー：要。** 復元・読込・手取り連携に影響。Astra／Medium が同一候補の許可表、互換例外、無変更対照と拒否後の修復を読む。

| 社会保険モード | 合法な標準報酬入力モード |
| --- | --- |
| kyokai-auto | exact-standard-remuneration / estimate-from-remuneration |
| manual | manual-total |
| unsupported-uncomputed | unsupported-uncomputed |

- 既存UIが発行する4ペアを正規仕様とし、一つの判定で calculated の直接parse・新規／該当編集・外部JSON取込（旧版は既存のメモリ内移行後、preview／確定より前）・計算を守る。残り8ペアを合法にしない。不整合はフィールド名と直す経路を案内し、入力元データを改変せず、書込・置換0件。不正ペアを自動解釈・正規化・0円扱いしない。合法ペアの項目不足はペア不一致と別。legacy-manual の枝はこの表の外。
- 起動時に既存の保存正本に既知のenum同士の不整合がある場合だけ、構造・他の不変条件を通常どおり検査したうえで、該当プランだけ要修復として読み取り・表示し、手取り・月額・概要・連携等の算出は不成立。他のプランや保存領域ごと初期化せず、既存データを書き直さない。通常の外部取込へこの互換経路を流用しない。状態を失わせないために、無関係な編集の保存時は、同じIDの不整合プランを直前の読取済みデータから内容不変で持ち越す場合のみ可。該当プランのモードを利用者が明示選択し正規ペアを保存すれば再計算できる。現用領域を読めない場合に別領域へ自動保存しない。現行キーがなく旧保存キーだけに不整合がある場合は、起動時に自動移行保存せず旧バイトを保全し、正規の復旧・明示修正でだけ現行領域へ移せるよう案内する。通常exportが復元できない形式のバックアップを新たに成功扱いしない。修復を案内し、必要なら既存正本の非改変保全・復旧判断へ戻す。解析怪しい他エラーや未知enumに例外を広げない。
- 合成対照：3×4の全組合せ、直接作成・変更、現行／旧形式のimport拒否と書込0、現行／旧保存キーのみでの起動・自動移行書込0・未算出・他プラン保持・無関係編集・同一プランの明示修正・再読込・復元可能な再export。strict／互換の使い分けは実際のHTTPとWindows単一HTMLの正規入口で確認し、TASK-057の保存契約、TASK-063/065/066/070のエラー・復旧・容量・旧形式の回帰を維持。エラーの全体例外で正本を失わせない。


## 着手記録

- 担当セッション方式。共通規定の適用版・着手時最新読取版はともに上記 SHA（AGENTS.md・RULES.md）。担当は Codex GPT-6.2 Sol／Medium。
- 新規流入と既存保存の読み取りを分離する。前者は書込前に拒否し、後者は該当プランだけ表示と算出を分離し、無関係な書込では原票のプランを維持する。合格条件は上記対照と同一候補の試験・独立レビュー。
- ノートPCは TASK 専用作業木・一時領域・証拠先と隔離プロファイル。構造・保存・算出を担当試験で確認し、独立実装レビューは別の Astra／Medium が差分と試験済み SHA を照合する。開発PC側の追加実機証拠は運航が別の受け口担当から回収する。
- 実装・合成試験・独立レビュー手配を許可。push は両機で同一の未push候補を確認し、必要な試験・レビューが合格した後。PR 作成・main 統合は対象外。

## 記録の照合（2026-12-10）

統合後に状態欄を実態へ合わせた追記。過去の記述はその時点の記録として残す。今回は試験・実機確認を実行していない。

- 統合：[PR #83](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/83)。候補（PR head）`08d8bbd5bb0c5f58de8cdf4e6705fcb83b7d0c1b`、統合コミット `6df6eee750ff860f3212cae7d2d128b43a163dc6`。head と統合コミットのツリー：同一。
- 独立実装レビュー：R2 合格・必須0件（PR #83 本文）。
- 実機：開発PCの push済み取得で HTML ハッシュ一致と代表12項目が合格（PR #83 本文、運航報告）。統合後はノートPCの隔離 Edge で確認（担当セッションの返却報告）。
- 未確認：ノートPCの通常 Main バッジ経由の起動、開発PCの統合後 Main 確認。
