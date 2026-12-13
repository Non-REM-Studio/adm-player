# 第三者コードとライセンス通知

更新日 2026-12-13（日本時間）

Non-REM ADM Playerの自作コードと文書には [MIT License](LICENSE) を適用します。同梱する第三者コードには以下の通知が付属します。

## 同梱するコンポーネント

| コンポーネント | 確認した出典・適用通知 |
| --- | --- |
| `opus-decoder` 0.7.11、`@wasm-audio-decoders/common` 9.0.7 | Ethan Halsall、MIT。ブラウザ配布版のUMD入口をESMへ変更し、内蔵の `puff` を後述の再ビルド品に置き換えています。[Opusデコーダー通知](licenses/third-party/opus-decoder.NOTICE.txt) |
| `simple-yenc` 1.0.4 | Ethan Halsall、MIT。[LICENSE](licenses/third-party/simple-yenc.LICENSE) |
| libopus | Xiph.Orgほか、BSD条件。固定コミット `ddbe4838` のCOPYINGと一致し、特許ライセンスへの参照も含みます。[COPYING](licenses/third-party/libopus.COPYING) |
| opusfile由来のステレオダウンミックス | Xiph.Org Foundation and contributors、BSD条件。上流の `opus_frame_decoder.c` に複製元の通知があります。[上流Cソース](https://github.com/eshaz/wasm-audio-decoders/blob/8f2428c1cd96b54dab74836c8471ff75fe35cbee/src/opus-decoder/src/opus_frame_decoder.c) · [COPYING](licenses/third-party/opusfile.COPYING) |
| 改変版 `puff` 2.3 | Mark Adler、zlib条件。上流がインライン化のために改変したソースを使用しています。[上流の改変表示](https://github.com/eshaz/wasm-audio-decoders/blob/8f2428c1cd96b54dab74836c8471ff75fe35cbee/src/common/src/puff/README) · [puff.hの通知](licenses/third-party/puff.LICENSE) |
| Emscripten 4.0.7 | 生成JS、メモリ管理などのランタイム。MITまたはUniversity of Illinois/NCSAからMITを選択しています。[LICENSE](licenses/third-party/emscripten.LICENSE) · [リンクマップに記録されたソースの著作表示](licenses/third-party/emscripten-runtime.NOTICE.txt) |
| musl libc | Emscripten 4.0.7収録版。MITおよび原文に記載された個別条件。[COPYRIGHT](licenses/third-party/musl.COPYRIGHT) |
| compiler-rt | Emscripten 4.0.7のリンクマップにアーカイブのメンバーを確認したため、SDK収録の原文を含めています。[LICENSE.TXT](licenses/third-party/compiler-rt.LICENSE) |

## 内蔵した2つのWASM

- **Opusデコーダー**は、npmの `opus-decoder@0.7.11` とGitHubのリリースタグが配布したモジュールを使用します。Emscripten 4.0.7で再ビルドし、リンクマップ付きでもWASMの全バイトが一致しました。生成JSの主要部も、WASMの格納表現を揃えると固定した上流Git版と一致しました。[npm版](https://registry.npmjs.org/opus-decoder/0.7.11) · [GitHubリリース](https://github.com/eshaz/wasm-audio-decoders/releases/tag/opus-decoder%2F0.7.11)
- **`puff`** は、上流の改変版ソースを同じSDKのClangとwasm-optで再ビルドしたものです。旧版と同じWASM機能を指定しました。WASMのバイト列は更新され、展開したOpusモジュールは従来と一致しています。

リンクマップの内容、再ビルド手順、確認範囲は [WASM再ビルド記録](docs/wasm-rebuild-ja.md)、出典の固定リビジョンとSHA-256は [provenance.json](licenses/third-party/provenance.json) にあります。

## 配布物に含まれる通知

`npm run build` は本体のMIT本文と上記の第三者通知を、IIFE版・ESM版の先頭コメントに埋め込みます。再配布や再minifyでも、著作権表示・許諾条件・免責を保持してください。

[esbuild 0.28.2](https://github.com/evanw/esbuild)（MIT）は開発用bundlerです。配布JSの実行依存には含まれません。上流がexternalにしている `@eshaz/web-worker` も、この単一JSには含まれません。[上流Rollup設定](https://github.com/eshaz/wasm-audio-decoders/blob/8f2428c1cd96b54dab74836c8471ff75fe35cbee/src/opus-decoder/rollup.json)

公開するコードのMIT許諾は、検証音源や入力メディアの再配布には適用されません。
