---
schema: 1
id: TASK-058
title: "資産管理｜公開アダプターの端末固有参照を整理"
kind: chore
status: READY
mode: direct
risk: normal
owner:
branch: work/TASK-058
touches_paths: ["docs/ai/PROJECT_ADAPTER.psd1", "docs/ai/tasks/TASK-058.md"]
verification: NOT_RUN
runtime: NOT_REQUIRED
ci: NOT_NEEDED
next_action: "対象項目の未使用確認と根拠記録を済ませ、候補を確定して運航側へ返す"
shared:
---

# TASK-058｜資産管理｜公開アダプターの端末固有参照を整理

観測日: 2026-12-06 JST。[確認した正本](https://github.com/Osato-Gasu/Personal-Finance-Planner/blob/04f96ac5e5325246077d6a66e1d8db8313ebdd84/docs/ai/tasks/TASK-022.md)。共通の最新読取版は `23e4fbfee388b6bc81ba3e2a8f48cf010f65a5db`（AGENTS.md と RULES.md）。既存TASKの固定適用版を切り替えない。

## 優先度・範囲・合格条件

現行BACKLOGに未TASK化の製品機能候補なし。054〜057を対象外。TASK-022で見送った端末固有の絶対参照1件のみ、保守候補。P2、進行中の製品作業の後。

現行ツリーの公開PROJECT_ADAPTER.psd1の対象項目だけを検討。固定済みの外部利用者・旧Sharedの契約を照合し、未使用を証明できるか互換な明示入力を用意できる場合のみ扱う。不明な場合は変更せず根拠を記録。移行先の推測や他クローン自動選択なし。正常な明示checkout、2クローンの競合、未指定・不存在で書き込みなし、固定TASKの再入場を確認。製品、保存、HTML、起動挙動、ガバナンスCI、Git履歴は変更対象外。Cloudで静的確認、挙動を変える場合は既存のマシンと互換契約を追加審査。端末固有値は記録しない。

## 設計レビュー

T3外の読み取り専用 GPT-6.2 Astra／Medium と Claude Opus 5.5／Medium（利用許可済み・アカウント区分未確認）で同じ設計を独立に確認。R2は両者PASS。製品試験・実装開始の許可ではない。

先行TASKを妨げない保守。外部消費元を旧固定TASK、運航台帳、既存ツールで照合する。未証明なら無変更の結果を返す。

実装依頼の送出・本人の明示GOの確認・進捗は運航側。製品の候補push、Main統合、実データ操作、公開を今回の設計記録は許可しない。

## 着手記録（2026-12-06 JST）

- 経路: ai-dev-workflow 直接適用。開始時に Project Main `04f96ac5e5325246077d6a66e1d8db8313ebdd84`（`git ls-remote origin refs/heads/main` で照合）と共通リポジトリ main `23e4fbfee388b6bc81ba3e2a8f48cf010f65a5db` の `AGENTS.md`・`RULES.md` を同一コミットで読取した。冒頭の記録と一致し、適用版と最新読取版の差異はない。既存TASKの固定適用版は触れていない。
- 作業枝: `work/TASK-058`（基準 `04f96ac` の上に確定設計記録 `c112d24acf63621443df092d69b6da5cd56da306` を取り込み）。作業先はDEV-01標準の専用領域配下（実体パスは公開記録に書かない）。進行中の TASK-057 の作業枝・候補・専用領域は参照も変更もしていない。
- 許可: 実装・ローカル試験・ローカルコミットのみ。push・PR作成・Main統合・公開は未許可。実データ操作は対象外（`runtime: NOT_REQUIRED`、設計記録の `device: false` をここへ移記）。
- 独立実装レビュー（DEV-04）: 未確認。着手依頼に要否・理由の記載がなく、設計レビュー（R2両者PASS）は実装レビューを兼ねない。必要になった場合は候補SHAと証拠を渡せる。
- 設計記録のフロントマターを現行TASK形式（`tools/validate-ai-governance.ps1` の契約）へ整えた。設計の範囲・合格条件・記載内容は変更しない。

## 保守調査結果（2026-12-06 JST）

- 記録のみの PR #58 で確定記録を統合。Main `ef5e4975e90c542f306587a6f557c4b9487d78db` で c112d24a と同一 blob を確認。既存のステージ差分は TASK 文書の書式と着手記録に限られ、設計本文を保持しているため引き継いだ。
- 最新読取版: 共通 `a728f7a8d79e56b4da9ef2cab3ce517d083f43d4` の AGENTS.md・RULES.md。開始時の記録からの差分は DEV-05 の返却案内のみで、仕様・許可は変更なし。
- 対象は Paths.CanonicalLocalMain。Main のキー名検索で TASK-021・022 と関連報告を確認。旧 Shared の固定 SHA は SHARED_RULES.lock.yml で確認したが、固定済みの外部利用者・運航台帳まで含めた未使用の証明は得られなかった。互換な明示入力への変更も行わず、アダプターを維持する。
- 確認範囲は静的な差分・参照照合。Cloud 静的試験および checkout 互換試験は未実施で、合格とはしない。候補は記録のみで実装差分がなく、独立実装レビュー対象となる挙動変更なし。再開時は外部消費元の台帳と固定契約を取得して照合する。候補の push・統合は行わない。
