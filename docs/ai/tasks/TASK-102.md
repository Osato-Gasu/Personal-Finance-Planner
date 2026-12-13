---
schema: 1
id: TASK-102
title: "切替記録の発行日時に存在しない日付や時刻の欠落を認めない"
kind: fix
status: ACTIVE
mode: strict
risk: high
owner:
branch: work/TASK-102
touches_paths: ["src/data/portable-storage.ts", "tests/portable-storage.test.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-102.md"]
verification: NOT_RUN
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "候補の試験と独立レビュー、CI、統合後確認"
shared:
---

# TASK-102｜切替記録の発行日時を照合する

- 独立実装レビュー要。保存領域の切替に関わるため、別担当 GPT-6.3 Astra／Medium が試験済み候補の全差分と証拠を読み取り専用で確認し、必須指摘0件を求める。
- 基準Main f778db8393c4c6037f8ee240a32c763fe4f29307 の入口・PROJECT・BACKLOG・TASK・枝・PR・稼働を照合。READYなし。通常のバックアップメタデータとは別に、手動と自動の切替記録読取が対象。共通直接適用、適用・読取版 ai-dev-workflow fcf101cef223f1fb8041ccb07c7eaf5b13022f60 の AGENTS.md・RULES.md。
- 再現：合成記録で issuedAt だけを変更。平年の2月29日、4月31日、スラッシュ区切り、年のみ、日付のみが読取を通過。修正前17件中5件失敗、終了1（red.log）。
- 着手解釈：FILE_STORAGE.md の発行日時の条件を読取時に確認し、不正な記録を切替準備に渡さない。閏日・時差・秒省略などの有効な日時を元の文字列で維持。対象、確認番号、ハッシュ照合、保存・復旧形式、計算は変えない。対象・全体・個別試験、必須検査、Windows file://、CI、統合後確認を行う。
- 進行役依頼による担当セッション方式。当担当 GPT-6.3 Astra／Medium が実装・試験、指定の独立レビュー起動、製品枝・記録枝のpush、PR作成と合格後の両Main統合を担当。初回1/7。自力修正未使用。
- Main管理はノートPC。登録Developmentのrepos・Git管理先・専用workのcheckout・tmp・cache・evidenceと空きを照合。統合後の確認と証拠保全後に当担当が専用作業木と一時物を撤収。通常バッジと本人試用はuser_trial。自宅PC・実データ不使用。
