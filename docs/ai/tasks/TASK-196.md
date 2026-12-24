---
schema: 1
id: TASK-196
title: "送信者ロック解放後に未送信編集を再開する"
kind: fix
status: DRAFT
mode: strict
risk: high
owner: 未割当
branch: design/TASK-196-reschedule-sender-after-lock-contention
touches_paths: ["docs/ai/tasks/TASK-196.md","src/app/web/local-first/controller.ts","tests/local-first-operation-gates.test.ts","tests/operation-gates-browser.ts","tools/test-operation-gates-web.mjs"]
verification: PENDING
runtime: PENDING
ci: PENDING
next_action: "送信者ロック競合の赤対照を固定し、設計レビューへ渡す"
shared:
---

# TASK-196｜送信者ロック解放後に未送信編集を再開する

設計基点 Main `73fc04d0f5ee97dafb20b5f0f515131c29052a2c`。共通規定読取 `fb127f51a462c4909def38dc8fd7c11934dfea1f` の AGENTS.md／RULES.md。既存TASKの適用版・判定は変更しない。

## 事象・根拠
送信者ロックを別タブが保持中に起動したタブが取得に失敗すると、解放後も未送信の編集が自動送信されない。再読込すると送信するため、確認された実害は同期の滞留で、データ消失ではない。配備候補と現行本番で再現済みとの依頼元記録。現Main `src/app/web/local-first/controller.ts:4073` 付近の取得失敗即returnを実読し、その分岐に再予約がないことを確認した。本番の再実行はしない。[一次照合](evidence/TASK-195-196-primary-audit.md)

## 契約・合格条件
1. 同一対象の合成2タブ。Aが送信者ロックを保持し、Bは起動時に未送信編集を復元。Bがロック取得失敗した事実、保持中のB送出0、永続編集の不変を確認。Aが解放し通知も追加編集も行わない対照で、Bは再読込・手動再試行なしで既存送信経路から進み、当該編集を一度だけ確定する。基点では解放後も滞留し、再読込で送信する対照を取る。順序はテスト側バリアで固定し、ロック再試行／確定の観測上限と実測を記録する。
2. ロック不成立は送信結果ではない。編集、操作ID、再送回数・送出枠、失敗回数を消費しない。再試行を多重予約せず過密な再試行もしない。送出前は既存ロックと永続状態を再照合する。別タブが先に確定済みなら重複POST0、両タブの再開が交差しても同じ変更を二重適用しない。
3. 認可失効・停止・世代交代・恒久拒否・オフライン時に予約済みの起床で不許可の送信をしない。保留・競合、既存のバックオフと再送上限、TASK-174の系統照合と手動確認への切替を維持する。広域のロック置換、保存形式、同期プロトコル、認証、競合の勝者決定、TASK-195の未説明3件を対象外とする。
4. 変更前赤／修正後緑を決定的な合成試験と実ブラウザのIndexedDB・送信者ロックの双方で確認。配備前ゲートの1項目として結果を返す。TASK-195の分類完了とは独立。実装・配備・READY化は今回行わない。
