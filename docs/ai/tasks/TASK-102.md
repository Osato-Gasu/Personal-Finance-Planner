---
schema: 1
id: TASK-102
title: "切替記録の発行日時に存在しない日付や時刻の欠落を認めない"
kind: fix
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-102
touches_paths: ["src/data/portable-storage.ts", "tests/portable-storage.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-102.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: PASS
next_action: "user_trial：通常バッジと本人試用を後確認"
shared:
---

# TASK-102｜切替記録の発行日時を照合する

- 独立実装レビュー要。保存領域の切替に関わるため、別担当 GPT-6.3 Astra／Medium が試験済み候補の全差分と証拠を読み取り専用で確認し、必須指摘0件を求める。
- 基準Main f778db8393c4c6037f8ee240a32c763fe4f29307 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。READYなし。通常のバックアップメタデータとは別に、手動と自動の切替記録読取が対象。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 再現：合成記録で issuedAt だけを変更。平年の2月29日、4月31日、スラッシュ区切り、年のみ、日付のみが読取を通過。修正前17件中5件失敗、終了1（red.log）。
- 着手解釈：FILE_STORAGE.md の発行日時の条件を読取時に確認し、不正な記録を切替準備に渡さない。閏日・時差・秒省略などの有効な日時を元の文字列で維持。対象、確認番号、ハッシュ照合、保存・復旧形式、計算は変えない。対象・全体・個別試験、必須検査、Windows file://、CI、統合後確認を行う。
- 進行役依頼による担当セッション方式。当担当 GPT-6.3 Astra／Medium が実装・試験、指定の独立レビュー起動、製品枝・記録枝のpush、PR作成と合格後の両Main統合を担当。初回1/7。自力修正未使用。
- Main管理はノートPC。登録Developmentのrepos・Git管理先・専用workのcheckout・tmp・cache・evidenceと空きを照合。統合後の確認と証拠保全後に当担当が専用作業木と一時物を撤収。通常バッジと本人試用はuser_trial。自宅PC・実データ不使用。

## 自力修正

- 初回候補 52147be887228fbf64c2a3a5b75e02a1c8623b3b（当担当、1/7）は対象86件・全体933件・[CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49059196839) 合格。第1回独立レビューで発行日時のNUL以降が無視される必須指摘1件により差し戻し。
- 再開時に基準Main・作業枝・適用版と最新読取版の一致を確認。同一担当の自力修正1回（2/7）として発行日時の文字列全体を照合する。既存の日時表現と保存切替の条件を維持し、指摘の再現・全検査・第2回独立レビューを行う。必須指摘が残れば停止。
- 初回候補に指摘の合成記録を追加し、18件中当該1件だけが失敗（終了1、red2.log）。

## 統合と確認結果

- 自力修正候補 53875a19c4684be15060efb35f3df7f4584e1c9a（当担当 GPT-6.3 Astra／Medium、2/7）合格。自力修正1回使用、支援なし。正式試験・レビュー・統合前の共通読取版は適用版と一致。
- 発行日時にNULと余分な文字列を含む例を含め18件合格。対象4ファイル87件、全体43ファイル934件、制度77件・NISA68件・iDeCo86件・総合28件、型・lint・書式・ビルド・launcher鮮度・差分・ガバナンスがすべて終了0（results2.txt）。手元の混合改行で書式検査が終了1となったため、同一候補のLFに一致させて再検査した（format-HEAD2.log）。Windows隔離Edgeのfile:// 6画面も終了0。実行時通信・コンソールエラー・画面エラー0（portable2.log）。
- 第2回独立実装レビューは別担当 GPT-6.3 Astra／Medium、読み取り専用・一時実行。全4ファイルと同一候補の証拠を照合。初回指摘解消、必須0件・任意0件、終了0（review2.txt）。
- [候補指定CI](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/49061445018) 成功、終了0。[製品PR #153](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/153) を 18942329b9e89ed4799e26ca8658c5ef3f173872 でMain統合。候補と統合版のtreeは 5474d1a33d8494c5d160f73d30180310d46437df で一致。統合版で対象87件・全体934件・launcher鮮度を再確認し、すべて終了0。
- 記録枝は本票のみ。製品差分がないため製品試験・独立レビュー・CI結果を再利用。両端末の通常バッジ確認・本人試用はuser_trial。自宅PC・実データ不使用。
