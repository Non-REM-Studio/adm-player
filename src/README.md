# ライブラリのソース

内部ES Modulesを以下へ分割しています。公開入口は `index.js`、ブラウザglobal入口は `browser.js` です。

| ファイル | 責務 |
|---|---|
| `adm-reader.js` | RIFF/RF64/BW64、Oggタグ、ADM XML/chna、UID対応。window公開・document変更を除去 |
| `ogg-opus-demuxer.js` | Ogg packet復元、CRC/serial/sequence/continuation/EOS検査 |
| `adm-audio-decoder.js` | PCM/Opus展開、進捗、中断、track・メモリ上限 |
| `opus-decoder-adapter.js` | 0.7.11の版依存options、pre-skip、outputGain、free |
| `opus-decoder-vendor.js` | 同梱decoder/WASMのESM wrapper。OpusデコーダーのWASMは上流と一致し、puffは再ビルド版 |
| `adm-timeline.js` / `math.js` | 時刻評価、jump補間、角度・gain・extent |
| `spatial.js` | HRTF、簡易spread、LFE、インスタンス別の向き |
| `adm-player.js` | load/transport、AudioParam予約、資源寿命、公開API |
| `layouts.js` | 既存PCM presetとマスク位置 |

## コードの由来

`adm-reader.js` は、Non-REM StudioのSurroundWebPlayerに含まれていた `adm-bwf-parser.js`（2026年10月2日取得）をES Module化したものです。元ファイルの著作表示は `Copyright (c) 2026 Takayuki Noami / Non-REM Studio. All rights reserved.` です。

`opus-decoder-vendor.js` は既存UMDの入口をESM公開へ変更し、Worker未対応環境でもmain-thread decoderが読み込める代替classを加えています。展開用のpuffは再ビルド版です。[WASM再ビルド記録](../docs/wasm-rebuild-ja.md)
