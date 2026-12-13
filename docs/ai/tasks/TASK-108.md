---
schema: 1
id: TASK-108
title: "永続化の境界と既存データの移行を整える"
kind: feature
status: DONE
mode: strict
risk: high
owner:
branch: work/TASK-108
touches_paths: ["src/data/**","src/domain/**","src/app/**","tests/**","tools/**","Personal-Finance-Planner.html","docs/ai/tasks/TASK-108.md"]
verification: PASS
runtime: PENDING_USER_TRIAL_LATER
ci: NOT_REQUESTED
next_action: "user_trial：通常バッジ確認と本人試用を後確認"
shared:
---

# TASK-108｜永続化の境界と既存データの移行を整える

- 固定設計・許可・運用・端末と試験枠：[共通設計](../design/savings-and-web-20261213.md)。設計基点 `224dc6f27ee73492a2b8e093eee416fa81d2c8f0`、共通読取・適用版 `fcf101cef223f1fb8041ccb07c7eaf5b13022f60`。依存：なし。本記録は実装着手・発注ではない。
- 現行storage-repositoryとlocalStorage／Windows file:// のIndexedDB／月末実績の入口を棚卸しし、保存・移行の境界を共通化。現行AppState v10と既存形式・ローカルrevisionは互換にし、必要なschemaVersion移行だけを明示する。クラウドrevisionとローカルの世代は別。v1〜現行の対応範囲、プレビュー確定前は書込みなし、同じ変換を繰り返しても結果不変。
- 正本を一度だけ選ぶ手順、JSONバックアップ・完全復旧用アーカイブの区別、移送用データの棚卸しと合成フィクスチャまで。選択時にモジュール／月末履歴・確定／対象数を表示・照合し、読み出しや変換だけでは旧側を書き換えない。D1への取込・切替は110。同じインストールで既存保存・復元、金額・計算、通常バッジの挙動を変えない。
- 合成で旧localStorage、現行IndexedDB、通常JSON、完全アーカイブを個別に照合し、複数候補を自動合成しないこと、履歴不足・破損・取消・競合時の無変更を確認。Windows file:// は登録ノートPCの既存入口に対応する隔離確認。独立実装レビュー：要（現行正本・移行・保存の互換と保全）。

## 着手解釈

- 固定版 fc0e81f966369a2a24e93e3e0b961743e1d4bc27、Main 3831bb3046b3d160a6e8e457d29222b9d3ddcbdd、共通 AGENTS.md・RULES.md の読取・適用 fcf101cef223f1fb8041ccb07c7eaf5b13022f60。担当セッション方式（GPT-6.3 Astra／Medium、初回、自力修正1回後はDEV-03の支援順）。依頼により当担当に108実装、独立レビュー起動、製品・DONE両枝のpush・PR・合格時のMain統合許可あり。保存保全のため試験済みSHAを別の読み取り専用Astra／Mediumで確認する。
- 旧保存の自動昇格を伴わずに一つの入口を選び、既存の検証・変換を通した業務情報だけを照合できるようにする。各形式の合成例で月末の訂正を含む件数・内容の維持と異常時・取消時の無変更、既存保存・復元・計算と配布HTMLを確認する。切替・実データ・配備は扱わない。
- 登録ノートPCでMain管理・統合、専用work/TASK-108配下のcheckout・tmp・cache・evidenceを使用。Windows file:// は隔離プロファイルで確認。依頼により両PCの通常バッジ確認・本人試用は user_trial に残し、実際の保存領域は開かない。証拠を残し専用生成物は撤収する。

## 一度だけ選ぶ手順と移送範囲

1. 本人と運航で使用中のプロファイルと入口を特定し、編集を止めて元の完全復旧用アーカイブを保全する。旧共有キーは版を、月末保存はHTTPまたは対象ファイルを、IndexedDB／アーカイブは台帳内の対象ファイルを一つ指定する。別候補の自動探索・合成はしない。通常JSONは既存の復元用で、ここでは照合専用。
2. 元画面・原本のモジュール別件数、月別対象・下書き・確定・全訂正と有効版を控えて照合する。migrationSelection の一つの操作で一つの移行元を選び、表示を確認する。不一致・未修復・破損・取消・競合なら破棄し旧正本を維持する。通常起動には組み込まない。
3. v1〜9は既存変換でv10へ、v10は再検証のみ。AppState全体（世帯・給与・手取り・収入・家計・連携・積立・投資・年次計画・月末全履歴・画面・バックアップ設定）を移送対象とし、台帳の端末識別子、パス、消費記録、照合情報、保存世代・revisionは元だけに残す。クラウドrevisionは発行しない。切替は110で別途許可・照合し、成功後の旧バッジは復旧専用とする。

## 統合と確認結果

- 初回候補 6f9a38ccf45fb42f5f29b88f12859c88a4b31db6（当担当 GPT-6.3 Astra／Medium、1/7）合格。自力修正・支援なし。正式試験・レビュー・統合前に共通 AGENTS.md・RULES.md の読取版と適用版の一致を確認。
- 合成データで旧localStorage、月末保存、現行IndexedDB、通常JSON、完全アーカイブを照合。単独選択、再変換、全訂正履歴と有効版、取消・破損・履歴不足・同件数の別版・競合時の保全を確認。対象8ファイル160件、全体44ファイル951件、制度77件、NISA68件、iDeCo86件、総合28件、型・lint・書式・配布HTML鮮度・ガバナンス・差分が各終了0（候補SHA別 results.txt と各ログ）。手動CIは未依頼・未実行。
- Windows隔離Edgeの移行試験と既存ポータブル版試験が各終了0。6画面で外部通信・コンソールエラー・画面エラー各0件、root・dist・7コピーのSHA-256は 9a18372984b93c6ea95cdad663da57192b3f0e6a64f73ec165f5c157707e7383（edge.log、portable.log）。
- 指定の codex exec で独立した読み取り専用 GPT-6.3 Astra／Medium（ephemeral）が試験済み候補の全10ファイルと証拠を照合し合格、必須0件（review.txt）。任意1件は月ごとの下書き有無の表示。集計表示と月別内部照合は実施済みで、候補は維持した。
- [製品PR #166](https://github.com/Osato-Gasu/Personal-Finance-Planner/pull/166) を 5f1c95292781d542eacb61eb61ffbcec995f027c でMain統合。候補と統合版のtreeは 3524947068cec593a18581896f78a6f074a0442f で一致。統合版でも対象160件・全体951件・Windows隔離Edge移行・配布HTML鮮度が各終了0（統合SHA別 results.txt）。DONE記録は本票のみで製品判定を再利用する。
- 通常バッジ確認・本人試用は依頼どおり user_trial。実データの選択・実移行・切替は未実施。後続TASK・資源作成・配備は対象外。
