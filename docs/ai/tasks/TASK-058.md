---
schema: 1
id: TASK-058
title: "資産管理｜公開アダプターの端末固有参照を整理"
kind: chore
status: MERGED
mode: direct
risk: normal
owner:
branch: work/TASK-058
touches_paths: ["docs/ai/PROJECT_ADAPTER.psd1", "docs/ai/tasks/TASK-058.md"]
verification: PASS
runtime: NOT_REQUIRED
ci: NOT_NEEDED
next_action: "統合済み。専用領域の撤収の確認待ち"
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

## 実装記録（2026-12-06 JST・再開）

- 再開経路: 運航側からの実装依頼で再開（DEV-01 の実装依頼の入口。この送出は本人依頼と同一扱い）。許可は着手記録どおり実装・ローカル試験・ローカルコミットのみで、push・PR作成・Main統合・公開は未許可のまま。
- 版照合（再開時）: Project Main `9ef41462ed7a1ff3c32628863e6caaa66aa1bd6c`（`git ls-remote origin refs/heads/main`）。基準 `04f96ac` からの差分は `docs/ai/tasks/TASK-054.md` と本TASK文書のみで、アダプター・tools・製品は同内容。共通リポジトリ main `7bccc431df0691db31d8ccae06bbff612d8de99e` の AGENTS.md・RULES.md を読取。適用版 `23e4fbfee388b6bc81ba3e2a8f48cf010f65a5db` との差分は DEV-03 の依頼経路文言の統一と DEV-05 の「本人の次の一手」の追加のみで、本TASKの仕様・合格条件・許可は変わらないため適用版を維持する。前回読取 `a728f7a8d79e56b4da9ef2cab3ce517d083f43d4` からの差分は DEV-03 の依頼経路文言の統一のみ（「本人の次の一手」は既に前回読取に含む）。
- 取り込んだ証拠: 運航側の3台（ノートPC・開発PC・自宅PC）の調査で、対象キーが「定義と文書上の言及のみで、実際の使用（参照・読み取り・呼び出し）0件」と確定。保守調査結果で欠けていた「外部消費元の台帳と固定契約」を含む未使用の証明が揃い、記録の「未使用を証明できる」経路が成立した。
- 静的照合の追加（基準 `04f96ac` ツリー）: キー名 `CanonicalLocalMain` の参照は、アダプター定義1件と凍結履歴（TASK-021・TASK-022 の記録、TASK-021 の報告）、本TASK文書のみ。端末固有の絶対パス値の言及はアダプター1件と凍結履歴（`docs/ai/DECISIONS.md`・`docs/ai/handoffs/**`）のみ。アダプターを読む現行ツール（validate-ai-governance・validate-project-overlay・test-shared-sync-contract・test-shared2-bootstrap-smoke・test-governance-contract・test-task-formats・test-shared-sync-step-exit）はいずれも本キーを要求・参照せず、`.github/workflows/**`・`src/**`・`tests/**`・`package.json` にキー名とパス値の参照はない。
- 台帳文書の判断: `docs/ai/DECISIONS.md` の GOV-014（2026-08-24）が本パスを invariant として規定する。同文書は退避済み運用の履歴で「It is not a rule, approval or current routing owner. ... use the exact Shared lock and `PROJECT.md` instead」と自己規定し、PROJECT.md の棚卸し（2026-10-11）も凍結履歴として変更せず保存すると定める。現行の正本（PROJECT.md・共通 RULES.md・SHARED_RULES.lock.yml）は本キーも invariant も要求しない。よって台帳の書き換えは本整理に不要と判断し、凍結履歴は一切変更しない（記録の範囲を超えない）。
- 実施内容: `docs/ai/PROJECT_ADAPTER.psd1` から `Paths.CanonicalLocalMain` の1行を削除（実装コミット `197823e9211edd35c1714ae4428ef7520ee4796f`。キー1行のみの削除）。移行先の推測・追加、他クローン自動選択、互換な明示入力の追加はしない（未使用が証明されたため明示入力を用意する必要がない。記録どおり）。端末固有値は本TASK文書と返却報告に転記しない。
- 記録の挙動確認項目と対応（いずれも消費元0件の静的確認に基づく）:
  - 正常な明示checkout: 本キーを消費するcheckout経路はツリー内に存在しない。現行の明示checkout（正規cloneと専用checkout領域）は本キーを参照しない。
  - 2クローンの競合: クローンを選択する消費元が存在しないため競合経路なし。
  - 未指定・不存在で書き込みなし: キーを読む経路が存在しないため、不存在時に読み取り・書込みは発生しない（削除後がこの状態）。
  - 固定TASKの再入場: TASK-021・022 は本キーの所見を記録するのみで消費せず、再入場条件に本キーの要求はない。
- 挙動変更の有無: 消費元0件のため実行時挙動の変化はない。「挙動を変える場合は既存のマシンと互換契約を追加審査」には該当せず、追加審査は不要。静的確認と検証はこの端末（Windows・PowerShell 7・Node 24）で実施し、前後比較は同一環境・同一コマンドで行った。
- 検証（基準 `04f96ac`（専用baseline領域）と候補を同一環境・同一コマンドで比較。各ログは専用領域の evidence 配下に保存、実体パスは公開記録に書かない）:

  | 検査 | 基準 | 候補 |
  | --- | --- | --- |
  | validate-ai-governance.ps1 | PASS | PASS |
  | validate-project-overlay.ps1 | PASS | PASS |
  | test-shared-sync-contract.ps1 | PASS | PASS |
  | test-governance-contract.ps1 | PASS | PASS |
  | test-task-formats.ps1 | PASS | PASS |
  | validate-audit-identities.ps1 | PASS | PASS |
  | test-shared2-bootstrap-smoke.ps1 | FAIL（既存・lock の semver） | 同一出力 |
  | test-task020-boundary.ps1 | FAIL（既存・`.claude/skills/ci/SKILL.md`） | 同一出力 |
  | validate-task-001-boundary.ps1 | FAIL（既存・TASK-001 時代との比較） | 同一出力 |

  既存FAILはアダプターと無関係の理由で基準時点から不変（前後の出力は同一、スクリプト配置パスの表記のみ差分）。
- npm検証（候補・`npm ci` 後）: `npm run typecheck`・`npm run lint`・`npm run format:check`・`npm test`（31ファイル・648件 PASS）・`npm run verify:launcher`（launcher freshness PASS）の全項目 exit 0。実行環境の制約で `npm run` の既定 script-shell（cmd.exe）が外部コマンドを解決できなかったため、プロセス限定の `npm_config_script_shell` に PowerShell 7 を指定して同一コマンドを実行した（グローバル・リポジトリの npm 設定は変更しない）。
- 差分範囲: `git diff --name-only 04f96ac..候補` は `docs/ai/PROJECT_ADAPTER.psd1` と `docs/ai/tasks/TASK-058.md` の2件のみ（touches_paths どおり）。凍結履歴（evidence・handoffs・TASK-021・TASK-022・`docs/ai/DECISIONS.md`・CURRENT_STATE.md・BACKLOG.md）と製品（src・tests・docs/product・`Personal-Finance-Planner.html`・`index.html`・package.json・package-lock.json）・Git履歴・ガバナンスCI は不変。`git diff --check 04f96ac..候補` は exit 0。
- 候補: 実装コミット `197823e`（アダプター削除）と本記録更新コミット。最終候補の完全SHAは返却報告に記す。候補の push・PR・Main統合は未実施（未許可）。
- 独立実装レビュー（DEV-04）: 未確認のまま。実装差分はキー1行の削除と本記録の追記のみで挙動変更はないが、要否の判断は運航側が行う。候補SHA・検証ログ・証拠は専用領域に保存済みで渡せる。
- 独立実装レビューの運航側判断（2026-12-06 JST）: 不要。3台で不使用が証明された定義の除去と記録の更新のみで挙動変更がなく、記録にレビュー必須の指定もないため。
- 撤収: 専用領域（baseline・checkout・evidence・tmp）は統合後のDEV-05撤収条件まで維持する。

## 記録の照合（2026-12-10）

統合後に状態欄を実態へ合わせた追記。過去の記述はその時点の記録として残す。今回は試験・実機確認を実行していない。

- 統合：[PR #61](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/61)。候補（PR head）`155a5739a3baa0125143cec0f240059f7637cacf`、統合コミット `39c44a006a2da20d628c0fc3e26ff1b8411bafe6`。head と統合コミットのツリー：差分あり（取り込み先の別変更によるもので、自動マージの結果と一致）。
- 独立実装レビュー：不要（運航側判断、記録済み）。
- 実機：実機対象外（runtime: NOT_REQUIRED）。現行 main の PROJECT_ADAPTER.psd1 に CanonicalLocalMain がないことを今回照合。
- 未確認：専用領域の撤収、統合時の CI 結果。
