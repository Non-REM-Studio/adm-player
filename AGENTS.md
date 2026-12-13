# ADMPlayer.js 開発方針

- 日本語で簡潔に報告し、実装済み・設計案・静的確認・ブラウザ確認・聴感を分ける。
- 本リポジトリはADMPlayer.jsの独立ライブラリ開発用。公開クラスは `ADMPlayer`、配布目標は `adm-player.min.js` 一本（Opus decoder/WASM込み）。
- 現状はローカル開発版のライブラリ・ビルド・デモが実装済み。実装済み範囲は `docs/status-ja.md` で確認し、未対応や未検証を利用可能・合格と書かない。
- `docs/implementation-plan-ja.md` を実装方針、`docs/status-ja.md` を現状の正とする。
- 実装は `src/` で行う。元アプリに由来するコードの出典と著作表示は `src/README.md` に、第三者通知の出典とSHA-256は `licenses/third-party/provenance.json` に記録する。
- UIや固定DOM IDに依存しない。metadataの検査ではAudioContextを作らず、`load` は勝手に再生しない。借用AudioContextをdisposeでcloseしない。
- ADM BWF PCMと独自 `adm-opus-proxy-v1` を区別し、UID/chna対応を推測で固定しない。初期proxy対応条件はfamily 255、identity mapping、uncoupled mono。
- 時刻同期を描画ループから分離し、AudioContextの時計を基準にする。seek/stop・load競合・中断・自然終了・資源解放を扱う。
- 初期分離では既存HRTF、LFE、gain、extent、非ADM channel monitorの挙動を把握して保持する。完全なADM適合やDolby互換・認証は主張しない。
- 外部依存やビルドツールは必要時に最小限導入する。導入時は出典・版・ライセンス・単一JS配布への影響を確認する。
- 音声サンプル、納品マスター、秘密情報、生成物をコミットしない。再現に使うローカル音声はSHA-256と入力条件を記録する。
- 変更に応じて `npm run check` と `git diff --check` を実行する。音声処理の変更では別途、同じ入力によるブラウザ実行検証を行い、未実施項目を残す。
- `main` でGit管理し、ユーザーの無関係な変更を保持する。remote設定・push・公開・元Webアプリの移行は指定された範囲で行う。
