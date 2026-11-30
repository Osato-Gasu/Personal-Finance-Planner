---
schema: 1
id: TASK-049
title: minimatch の解決更新と lint の互換維持
kind: chore
status: IN_PROGRESS
mode: strict
risk: high
owner: ローカルCodex（初回実装・試験）
branch: local/TASK-049
touches_paths: ["package-lock.json", "src/domain/take-home-current-context.ts", "src/domain/take-home-linked-calculator.ts", "src/domain/take-home-plan.ts", "src/modules/investments/investments-view.ts", "Personal-Finance-Planner.html", "docs/ai/tasks/TASK-049.md"]
verification: PENDING
runtime: PENDING
ci: NOT_RUN
next_action: 試験済み候補と証拠を依頼元に返却し、別経路の独立実装レビューとWindows実機確認へ渡す
shared:
---

## 着手と受入

- 独立実装レビューは必須。依存更新と既存の計算入力・保存互換に関わるため、試験済みSHAのlockfile・lint・計算と保存互換・UI・生成物を対象とする。依頼時点で独立設計判定（Astra／Medium、Opus／Medium）の反映済み。独立実装レビューはT3内で起票しない。
- GitHub Main・基準はともに 3b9bb56402ccd13973bd590a83660a768e83390e。ローカル入口と同一blob。AGENTS.md・PROJECT.md・BACKLOG・TASK・枝・PR・稼働の照合で重複なし。TASK-048および正規Mainは変更しない。
- 直接適用版・着手時読取版は共通 main 3a22d81d211439cc157213190ad14c2796a66d50 の AGENTS.md と RULES.md。DEV-03の初回は現担当。対象内の不具合確定時だけ同担当の自力修正1回、以後は所定の支援順と個別許可。DEV-06はCodexのため非該当、DEV-07も非該当。
- 現セッションに限定実装、ローカル候補固定と合成入力の自動試験を許可。push・PR・CI・Main統合・他セッション起動・正式起動・実データ・OS設定は対象外。単一書込みを維持し、担当・経路・作業場所・候補・証拠・残り枠と許可を再開時に照合する。専用checkout/evidence/tmp/cacheの所在と撤収条件は非公開の実行記録で管理する。
- package.json不変。ESLint 10.16.0、typescript-eslint 8.74.0、config-array 0.23.7から必要な連鎖のみ解決。minimatch 11.0.8/11.0.9の公開版、integrity、3親のnpm ls、GHSA-g3hv-75wg-m249解消と新規告知0を確認。一括更新、overrides、audit fix、攻撃再現なし。
- 旧年額キーは保存互換境界で維持し、算定には使わない。既定値、列挙順、公開型、deprecated、null/数値/欠落/無効値、JSON往復を維持。投資画面は副作用のない破棄読み取りだけを除去する。許可された5診断以外の増加、互換性や副作用の未証明、範囲外の変更が必要なら停止する。
- lint対象・実効検査・既存合成負例を比較。基準・候補の合成計算/入力/保存・復元/UIとmerge_check、全体610件相当、生成root HTMLの一致を確認。基準との差は生成元に対応付ける。Windows file:// 実機および本人操作は自宅で代行せず、必要な証拠票をノートPCの正規担当へ返す。


## 候補の作り方と引継ぎ

- 11.0.8と11.0.9は同じ依存範囲で対象告知を解消し、依存更新直後のlint結果も同一。11.0.9はextglobで追加の挙動変更を含むため、追加の挙動変更を避ける11.0.8を採用。既存範囲に入るsemverとignoreは据え置く。
- 基準の旧キーは生成3箇所でnull。既存parseの判定を共有の保存互換境界に移し、正規化時に欠落をnullへ変換しない。旧キーを算定する参照はない。
- 投資rendererの唯一の製品呼出元はapp.ts。普通のオブジェクトリテラルのdata propertyとしてWindowを渡し、render末尾では値を破棄するだけ。型と呼出契約はそのまま。
- 追試・レビューは試験済みSHA、そのtree、基準との差分、合成証拠を同時に照合する。最終自動検証・候補履歴はSHAに結び付けた非公開実行記録で確認。必須の独立実装レビューとWindows実機の合格前は完了・統合扱いにしない。
