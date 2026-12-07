---
schema: 1
id: TASK-055
title: 数値入力UIを残りの画面へ展開
kind: feature
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-055
touches_paths: ["src/app/**","src/modules/**","tests/**","tools/test-portable-build.mjs","Personal-Finance-Planner.html","docs/ai/tasks/TASK-055.md"]
verification: PASS
runtime: PASS
ci: PASS
next_action: なし
shared:
---

# TASK-055｜数値入力UIを残りの画面へ展開

**TASK-054の完了が前提。** 054の共通契約と固定刻みを残り画面へ展開。変更幅の設定・保存は [TASK-056](TASK-056.md) のみ。

## 対象と手順
- 家計簿（固定・明細・シナリオ）、投資（NISA/iDeCo）、概要・ライフプラン、月末実績、返済計画、既存の設定画面の編集可能な数値すべて。テキスト形式の数値欄、モーダル、増減する行、条件付きの表示も、その場の更新先・単位・表示の条件まで含める。除外は054の契約と同じ。台帳を展開の前に閉じ、画面・定義キー・インスタンスキー・保存分類・試験IDを対応付け、コード定義と実DOMの照合で対象漏れを判定。
- 既存の単位と精度を変えない。例: 金額は手入力123457円を既定刻みの倍数に丸めない、率は項目精度が許すなら2.35%＋0.10ポイント＝2.45%、期間は24→25か月。既存の保存前提、保存中の無効化・エラー表示、アクセシビリティと狭幅の規則も054を参照する。
- 返済計画: 試算だけを更新し、月別上書きの空欄は継承、明示0は0。入力と計算結果、元利・月境界・二重計上防止、既存の合計・保存値を維持し、増減や画面離脱で金融データを書き込まない。月末実績: 連打も下書きにのみ反映。明示保存まで書込み・追加履歴0。別月・古い同一タブ・他タブとの競合の拒否、確定版・既存履歴の保全、既存世代チェックと排他を守る。
## 合格条件
- 全対象・除外と試験IDの対応を出し、追加行／分岐／別人物／別月の値を取り違えない。合成で金額・率・期間、空と0、無効押下、キー／タッチ、再描画、狭幅360/375/1280pxおよび既存320px回帰。全画面の単位と固定ステップの扱いが一貫。
- 同じ入力で基準と表示・計算・保存が同じ。家計・NISA/iDeCo・返済・月末・JSONの復元/取消/拒否、タブ競合、オフライン回帰を合成データで確認。同一SHAの正式Edgeで月末履歴と金融データへの副作用がないことを実測。
- 本人試用: 家計・投資で単位付き増減、返済で空／0、月末実績で増減後の下書きと明示保存を確認。
- 独立実装レビュー必須。全画面の適用漏れ、保存先の分離、返済試算・月末履歴の不変条件、実測の対応を判定。054で前倒しした即時保存の保護を重複実装しない。
## 共通の管理・受入
- 対象: Personal-Finance-Planner。設計照合 Main `b078f61521e60dde09b6ec9f3b613f7b7a200215`、共通 `0b6670756bfbd4c912e4430efc0592bb45a0dca1` の AGENTS.md／RULES.md。適用経路は ai-dev-workflow 直接。前段完了後に運航側が実装ベースと適用版を再照合する。設計登録のみ、製品実装・push・Main統合・公開の許可は含まない。
- 実装・自動試験は許可済みCloudを第一候補。正式実機は指定ノートPC・標準Edge・隔離した合成プロファイルの `file://`。型・lint・整形・全自動試験、ビルド、launcher鮮度・差分、候補SHAと実機証跡の一致を確認。独立レビュー（DEV-04）は試験済み完全SHAと証拠で行う。
- 各段とも候補の代表操作を担当が確認した上で本人試用・承認が完了条件。実装の明示GO・担当手配・送出・進捗の追跡はおさとう／むぎ。pushとMain統合は別許可。既存計算・端数・保存契約、通信なし・単一HTML・既存6タブ導線を維持する。
- 登録正本は今回の設計記録（3文書同一コミット）。実装枝は前段完了後のMainから運航側が正式手配時に用意し、未実装の設計枝を候補最新版として採用しない。

分割設計の独立判定と054・055・056の共通方針は [TASK-054](TASK-054.md) を参照。

## 実装着手（2026-12-06）

- 本人の 13:13 JST の着手承認をむぎ経由で受領。Main `9ef41462ed7a1ff3c32628863e6caaa66aa1bd6c` の TASK-054 は DONE。設計正本 `4c08425758496259b58876a00e9d01f2f32c1db8` を専用の `work/TASK-055` へ先に取り込んだ。
- 適用経路は ai-dev-workflow 直接。設計照合版 `0b6670756bfbd4c912e4430efc0592bb45a0dca1`、実装着手時の現行運用・読取版 `7bccc431df0691db31d8ccae06bbff612d8de99e`。両規定の対象ファイルは `AGENTS.md`・`RULES.md`。固定仕様・合格条件・許可は変更しない。
- Windows の登録領域の専用 checkout・tmp・evidence を使用。正規 Main 作業木、他 TASK、通常データには手を加えない。統合後に DEV-05 の条件を満たした時点で専用領域を撤収する。許可は実装・合成自動試験・記録更新・ローカルコミット・読み取り専用の独立実装レビューまで。push・Main 統合・公開なし。
- DEV-04 は必須。全画面の適用漏れ、保存先の分離、返済試算、月末履歴、不変条件と実測の対応を対象とする。本人試用は後段。

## 展開前の棚卸し

試験IDは `data-numeric-key` の定義キー。動的な編集対象は `data-numeric-instance` で区別する。単位・刻み・範囲の正本は `src/app/numeric-input.ts`。

| 画面 | 定義キー / 試験ID | インスタンス | 保存 |
| --- | --- | --- | --- |
| 家計 | budget-self-income、budget-partner-income、budget-global-share、budget-simple-expense | 連携対象ID／世帯 | submit |
| 家計 | budget-category-share、budget-expense-share、budget-expense-amount、budget-expense-cycle、budget-expense-occurrences | 新規用キーまたはカテゴリ／費目ID | submit |
| NISA | nisa-current-balance、nisa-current-book-value、nisa-used-limit、nisa-used-growth-limit、nisa-monthly-tsumitate、nisa-monthly-growth、nisa-purchase-amount | 計画ID、臨時拠出ID | immediate |
| iDeCo | ideco-employer-dc、ideco-other-pension、ideco-national-pension、ideco-additional-premium、ideco-monthly-contribution、ideco-current-balance、ideco-current-contribution、ideco-monthly-fee、ideco-receipt-age、ideco-tax-year、ideco-paid-contribution | 計画ID、スナップショット税年 | immediate |
| 運用シナリオ | investment-return、investment-fee、investment-inflation | 投資画面とシナリオID | immediate |
| ライフプラン | life-start-year、life-starting-assets、life-years、life-event-start、life-event-end、life-event-amount | 全体設定または新規用キー／イベントID | submit |
| 月末実績 | month-end-{takeHome,livingCosts,repayments,cash,nisa,ideco,principal,unpaidInterest,accruedInterest} | 人物・年月・借入ID | draft |
| 返済 | repayment-{cash,income,living,nisa,ideco,regularBudget,extraBudget,source-repayment,source-nisa,source-ideco,principal,rate,confirmed,accrued,monthly,day,regular-amount,bonus-amount,extra-amount} | 共通、基準・比較案と行キー、通常月・上書きの区別 | simulation |
| 設定 | settings-backup-reminder | 全体設定 | submit |

除外IDは `numericExclusions` に置く。専用日付・年月、選択肢の識別値、返済の借入先番号、読み取り専用の計算・履歴・比較結果、メモ・用途・出所・理由等の自由記述、真偽値とファイル選択は数量入力ではない。手取り・給与は TASK-054 の各定義を保持する。家計のシナリオ関連の数値は概要のライフプランおよび投資の運用シナリオにあり、家計に独立した数値フォームはない。

## 実装候補と判定

- 第1候補 `392935ea6966c1deb36a9f06e316127568ef0b29`｜実装担当：T3 Code / Codex｜DEV-04 **CHANGES_REQUIRED**（必須3件）｜自力修正1回を使用。複数計画に表示される運用シナリオの識別・フォーカス、家計の割合欄のネイティブ精度違反、submit フォームの保存中の増減を修正した。
- 修正候補 `eafd23de4a4d30507f62872bfae056f53a905caa`｜実装担当：同上｜自動試験 PASS、DEV-04 **APPROVED**（GPT-6.2 Astra／Medium、読み取り専用 Codex CLI、必須残0件）｜支援枠5枠未使用。次は指定端末の可視 Edge と本人試用。
- `eafd23de4a4d30507f62872bfae056f53a905caa` の型・lint・整形・ビルド・launcher 鮮度・基準からの差分検査と、標準 Edge 158.0.4370.45 の隔離 headless `file://` portable 全体 PASS。新規全定義を含む76定義を実 DOM と照合。320／360／375／1280px、返済の空欄継承と明示0の別、金融データ無変更、JSON 復元・取消・拒否、二タブ、給与の整数分、通信0を確認した。
- Vitest 全31ファイル662件・個別6ファイル251件、月末実績の隔離 Edge（`file://` を含む）とオフラインのタッチ・投資人物分離・保存排他は 候補 `6442cfafd4fdf63a299d0280c804d47916c273da` で PASS。後続差分は portable 試験内のブラウザー変数の修飾だけで製品・HTML・当該試験に差分がない。月末の連打・明示保存前に金融データ／履歴の書込みがないことと、古い編集・別月・他タブの保護を確認した。
- 単一 HTML SHA-256 `e2cd573b9a4c1928e1de929d7e02ab3462eb696113593713a0b8e3efc7eeb48d`。証拠は専用非公開領域の `evidence/verification-status.txt`、`static.log`、`vitest.log`、`focused.log`、`portable.log`、`month-end.log`、`touch-investment.log`、`independent-review-2.txt`。試験・レビューの前に共通現行 `7bccc431df0691db31d8ccae06bbff612d8de99e` の `AGENTS.md`・`RULES.md` を再照合。
- 本コミットは判定記録のみで、製品・試験・HTML はレビュー済み候補と同一。指定端末での可視 Edge の代表操作、本人試用と承認は未実施。push、CI、Main 統合、公開は行っていない。

## TASK-057 統合後の候補

- 進行役の許可で Main `f316642fa6233026741b635244744c9a0f889159` を `work/TASK-055` に取り込む。直前の PR #60 head は `e2dc7d9f7f84dc1f259ad8ec46678832a952eee5`。前回 CI run 47640233962 は手順27のみ失敗。共通現行 `7bccc431df0691db31d8ccae06bbff612d8de99e` の `AGENTS.md`・`RULES.md` を着手・試験前に再照合。
- TASK-057 の保存・引き継ぎ処理とその試験を Main から保持。TASK-055 の数値入力・各画面の差分は維持し、Store の保存中カウンターだけを Main の確定処理の外側に重ねた。旧 File 保存を前提とした月末試験は HTTPS 用に残し、現行 File 台帳では増減の書込なし、明示保存、履歴保全、古いタブ・別月の拒否を確認した。
- 全体 Vitest 669件、個別251件、型・lint・整形・ビルド・launcher 鮮度、PowerShell 7／5.1 のガバナンス検証と契約・補助試験、Edge／Chrome の隔離 `file://` 全回帰、Edge の隔離 HTTPS 月末試験が PASS。単一 HTML SHA-256 は `1168ca1756e34ca666a24a38f97aac15984d70b30996c78c1214f3fa07fa3eee`。CI 最終判定と本人試用は未確定。

## 本人試用と完了承認（2026-12-07）

- 2026-12-07、本人の試用 OK をむぎ経由で受領。TASK-055 を DONE とする。Main 版（統合済み）の確認として、ノートPC（PCN-HN2402）の Main 配置から本人が普段使う入口で起動・代表操作を確認した。保存正本パス `Main-preview-bbfe9b02`、Project Main `94aaf0fa37a6d0668be9263e1bddee58245fddfc`。
- 試用中の所見「ステップ量を設定する場所がない（基本給が1ずつしか増えない）」は、刻み幅の設定・保存を担当範囲とする [TASK-056](TASK-056.md) で設計済みであり、TASK-055 の合否判定には含めない。本記録更新に合わせて TASK-056 の確定設計記録を main に登録する。
- CI は最終候補 `3c7c6849963782bb96196e786a6bdca9dd2ce5c6`（[PR #60](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/60) head）の [Governance CI run 47657975833](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/47657975833) が PASS。前回 run 47640233962（手順27のみ失敗）の記録は変更しない。
- この更新は完了記録のみで、製品コードや配布 HTML は変更しない。記録時に、共通現行 `8231fb630977cd690b2fe008250f65a063e65f5a` の `AGENTS.md`・`RULES.md` と Project Main `94aaf0fa37a6d0668be9263e1bddee58245fddfc` の `AGENTS.md`・`docs/ai/PROJECT.md`・`docs/ai/BACKLOG.md` を照合した。
