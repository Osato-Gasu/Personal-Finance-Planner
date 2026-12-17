# Personal Finance Planner — 開発の入口

1. 作業前に、GitHub の最新の `AGENTS.md`・[PROJECT.md](docs/ai/PROJECT.md)・[BACKLOG](docs/ai/BACKLOG.md)、対象 TASK、作業枝・PR・稼働状況を照合する。製品の要件・設計・計算は [docs/product/](docs/product/) が正本。
2. **適用経路。** 固定済み・着手済み・経路を記録済みの TASK と合意済みの例外は、先に記録した版・担当・許可を照合する。旧ローカルCodex・Sharedの作業は [既存TASKとSharedの経路](docs/ai/PROJECT.md#既存taskとsharedの経路) で再開し、共通規定を直接適用する経路を既に記録した作業も、既定を選び直さず記録した経路で再開する。この変更が Project の Main へ統合された後に限り、それらに該当しない重複のない新規作業と、仕様未固定・実装や試作が未着手・適用経路未確定の DRAFT に [Osato-Gasu/ai-dev-workflow](https://github.com/Osato-Gasu/ai-dev-workflow) を直接適用する。既存作業か新規かを確かめられない場合は読み取りに限る。
3. **共通規定の読取。** 直接適用の経路では開始・再開・引継ぎおよび正式な試験・レビュー・統合の前に、共通リポジトリのリモート `main` の完全 SHA を確かめ、その同一コミットの `AGENTS.md` と `RULES.md` を読み、版とファイル名を TASK 記録に残す。既存 TASK の適用版と最新の読取版は区別し、変更は共通 DEV-01 の許す範囲で適用する。最新の両文書を照合できない間は読み取りに限り、古いローカル写しや旧 Shared に切り替えない。
4. [Project固有の開発・確認条件](docs/ai/PROJECT.md#新規開発ai-dev-workflow) と共通規定を両方守る。実装・セッション起動・作業枝への push・Main 統合の許可は別々に確認し、方式の指定だけでは操作しない。

現在状態の正本は TASK ファイル。生成物や古い表示から着手可否を決めない。Shared 2.x 時代の証跡・引継ぎ・TASK-020・状態文書は履歴として読む。

設計の意図（なぜそうしたか・見直してよい条件）は [PLANNER_INTENT.md](docs/ai/PLANNER_INTENT.md) を道しるべとして読む。仕様・状態の正本はリンク先と TASK 記録。
