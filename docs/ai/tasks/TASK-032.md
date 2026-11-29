---
schema: 1
id: TASK-032
title: 手動CIのActionをNode.js 24対応版に更新
kind: fix
status: DONE
mode: strict
risk: high
owner: ローカルCodex（単独実装・進行）
branch: local/TASK-032
touches_paths: [".github/workflows/ci.yml", "tools/test-governance-contract.ps1", "docs/ai/tasks/TASK-032.md", "docs/ai/reports/TASK-032/**"]
verification: PASS
runtime: NOT_REQUIRED
ci: PASS
next_action: なし。同一候補の試験・独立レビュー・実装統合SHAの手動CIを確認
shared:
---

## 着手条件

- GitHub Mainと取得SHAは `cf01d4755cbfe3faa649a49677924b58c777ca7d` で一致。最新MainのAGENTS・PROJECT・TASK・BACKLOG、作業状態、worktree、ローカル／リモート枝、PRを照合し、同一作業の登録・稼働・PRがないためTASK-032を採番した。TASK-031はDONEのまま。
- [ローカルCodexの新規開発](../PROJECT.md#ローカルcodexの新規開発)を適用。本セッションが単独で進行・実装・修正・隔離試験を行う。共通規定のAGENTS.mdとRULES.mdは `ed43e24f4381e0fa345ef65d799c033481c9fb2d` を参照のみ。基準Mainとは別であり、直接適用・DEV-06予約・Shared claim・Cloudは使用しない。
- 実装・修正、隔離試験、専用枝へのpush、通常PR、同一候補の必須試験と独立レビュー通過後のMain統合、統合後確認、証拠保存・自分の専用資源の整理・完了記録はユーザーが単独担当に許可済み。適格な実行がない場合の手動CIは実装統合SHAで最大1回。別途必須の承認は維持し、直push・強制push、公開、実データ・OS・GitHub設定変更、Shared実同期は対象外。
- **独立実装レビュー必須。** 高リスク範囲 `.github/**` を変更する。進行・実装から独立した読み取り専用の別担当が、試験済み候補SHAと証拠、Actionの参照先、Node.js 24とランナーの互換性、checkout・認証・キャッシュ・検査順序の維持を照合する。判定に影響する変更は再検証・再レビューする。

## Requirements

- 追加のユーザー許可により、統制契約テストの `actions/setup-node@v4` の固定2か所だけを `v5` に更新する。存在とSHAガードの順序の検査条件は不変。両ホストで旧固定による失敗を再現した。SharedSyncハーネスは対象外。

- `.github/workflows/ci.yml` のcheckoutとsetup-nodeを安定したNode.js 24対応版へ最小更新する。公式リリース・action.ymlでランナー要件、入力、認証・キャッシュ・後処理を確認する。警告抑制・環境変数による切替はしない。
- 手動起動のみ、candidate_shaガード、checkoutの履歴と対象SHA、`contents: read`、TASK-001専用refと検査順序を維持。権限拡張、.nvmrc・npmキャッシュ指定・依存・両PowerShellのSharedSyncハーネス・製品・root HTMLの変更は行わない。
- [TASK-031の実装統合](https://github.com/Osato-Gasu/Personal-Finance-Planner/commit/785c0dab6d56253eb0e23e76364969c15f00d81c)と[実行 46241531299](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46241531299)は比較基準のみ。新候補のPASSに流用しない。

## Acceptance

- 同一候補SHAでProject merge_check、root HTMLのバイト一致と鮮度、ワークフロー差分と参照版を確認し、独立実装レビュー通過後に通常PRでMainに統合する。
- 実装統合Mainに適格な実行がなければ一度だけ手動起動。candidate_sha・実行head・checkoutの一致、両PowerShellの正常59件と既存負例、Node検査から最後のEdge file:// portable、両Actionの後処理、対象2件のNode.js 20警告がないことを実行ログで確認する。その他の警告、非該当、未到達は区別し、失敗や送信不明の場合は再発火せず未完了とする。
- 製品差分がないため「最新版」「レビュー候補」「Main」の手動ブラウザー試用は非該当。既存のportable自動検査は維持する。

## 完了

- [実装PR #20](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/20) で候補 `0bc0e9630ea63d56da5568cc8527b31927012e79` をMain `d053192553b0304f7d817d37cf6c543a01620201` に通常マージ。同一SHAのProject merge_checkとroot HTMLの同一性・鮮度はPASS、独立実装レビュー第1回はAPPROVED。TASK-031はDONEのまま。
- [手動CI 46244948873](https://github.com/Osato-Gasu/Personal-Finance-Planner/actions/runs/46244948873) は対象の実装統合SHAに1回起動しPASS。candidate_sha・実行head・checkoutは一致。両PowerShellの正常59件と既存負例から最後のEdge `file://` portable、両Actionの後処理まで確認。対象2件のNode.js 20警告はなし。他の警告と非該当は報告に分離して記録。
- [報告](../reports/TASK-032/REPORT.md) と [試験証跡](../reports/TASK-032/verification.txt) に保存。必須の未確認なし。「最新版」「レビュー候補」「Main」の手動ブラウザー試用は非該当。記録のみの統合SHAでCIを追加起動しない。
