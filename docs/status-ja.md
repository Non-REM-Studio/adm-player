# 実装状態

2026-12-13（日本時間）の開発版 `0.1.0-dev`。実行検証の実施日は検証記録に記載しています。

| 項目 | 状態 |
|---|---|
| 独立ライブラリ | parser、demux、PCM/Opus、timeline、spatial、ADMPlayer実装済み |
| 公開API | inspect/decode、load/play/pause/stop/seek、volume、listener、space、PCM layout、levels、cancel/dispose |
| 単一JS | decoder/WASM込みIIFE `dist/adm-player.min.js` とESM `dist/adm-player.mjs` を生成 |
| デモ | 全機能HTMLと最小HTML。手元の対応音源を選択して再生。検証用OGGのパスを指定してデモ音源を準備可能 |
| 自動テスト | 公開候補ではNode 12件合格、skip/失敗0 |
| ブラウザ | macOSのheadless Chrome 158でIIFE・ESMともに10項目合格。[IIFE](verification/browser-2026-12-13.json) · [ESM](verification/browser-esm-2026-12-13.json) |
| Opus WASM | 4.0.7で上流のOpus WASMとバイト一致。puff再ビルド版で24トラックのPCMが旧版と全サンプル一致。[再ビルド記録](wasm-rebuild-ja.md) |
| コードの由来 | パーサーは元SurroundWebPlayerから分離。[ソース構成](../src/README.md)に出典と元の著作表示を記載 |
| 元ページ移行 | 未実施。元リポジトリ側の別作業 |
| 聴感・他ブラウザ・実納品BWF・背景/長時間 | 未検証 |
| Worker/streaming/独自HRIR | 未実装 |
| ライセンス・npm | 自作コードと文書にMITを採用。npm公開は未実施。[第三者通知](../THIRD_PARTY_NOTICES.md)を参照 |

実装契約は [API仕様](api-ja.md)、証拠と限界は [検証記録](verification-ja.md) を参照してください。生成JSはクローン後に `npm run build` で生成します。検証用音源の条件は [README](../README.md#デモ音源の準備) を参照してください。
