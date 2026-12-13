# 内蔵Opus WASMの再ビルド記録

実施日 2026-12-13（日本時間）。macOS arm64で二つのWASMを再ビルドした。

| モジュール | 上流配布版 | 公開候補の内蔵版 | SHA-256の比較 |
| --- | ---: | ---: | --- |
| Opusデコーダー | 93,685 bytes | 93,685 bytes | 完全一致。上流配布版のバイト列を保持 |
| `puff` | 2,665 bytes | 2,627 bytes | 不一致。旧版と同じWASM機能を指定した再ビルド品を採用 |

各SHA-256、npm配布物のintegrity、ソースの固定リビジョンは [機械可読の来歴](../licenses/third-party/provenance.json) に記録した。

## Opusデコーダー

公式emsdkの4.0.7（SDKリリース `ef4e9cedeac3332e4738087567552063f4f250d3`、Emscriptenリビジョン `8dc91db45bf96c174531006839472a3924d105aa`）を使用した。上流のMakefileは `8f2428c1cd96b54dab74836c8471ff75fe35cbee`、`modules/opus` は `ddbe48383984d56acd9e1ab6a090c54ca6b735a6` に固定した。Autoconf 2.73、Automake 1.17、GNU Libtool 2.6.2を使い、emsdk有効化後に上流ソースのルートで次を実行した。[emsdk](https://github.com/emscripten-core/emsdk/tree/4.0.7) · [固定Makefile](https://github.com/eshaz/wasm-audio-decoders/blob/8f2428c1cd96b54dab74836c8471ff75fe35cbee/Makefile)

```sh
make libopus-configure
make src/opus-decoder/src/EmscriptenWasm.tmp.js
```

`EmscriptenWasm.tmp.js` 中の `Module["wasm"] = base64Decode(...)` を復号した結果が、npm配布JSから取り出したOpus WASMと全バイト一致した。上流と同じJS後処理を適用し、WASM文字列を共通マーカーに置き換えて比較した生成JSも一致した。

`wasm-ld` のマップとアーカイブ抽出表を有効にした再リンクでは、生成JS全体のバイト一致も確認した。リンクマップには `libopus.a` に加えて次のメンバーが出現した。

- `libemmalloc.a` の `emmalloc.o` と `sbrk.o`
- `libc.a` の `__errno_location.o` と `emscripten_get_heap_size.o`
- `libcompiler_rt.a` の `stack_ops.o`

抽出表には `libjsmath.a` もあり、生成JSからの `Math.cos` 呼び出しと整合する。アーカイブからの抽出と、最適化後に最終バイナリへ残るコードは区別した。通知には、上記SDKのEmscripten LICENSE、musl COPYRIGHT、compiler-rt LICENSEと、リンクマップで確認したEmscriptenソースの著作表示を使用した。[第三者通知](../THIRD_PARTY_NOTICES.md)

## puff

`puff.c` と `puff.h` は同じ上流リビジョンの改変版を使用した。Clang 21.0.0git（LLVM `57025b42c43b2f14f7e58692bc19cd53d1b8a45e`）とBinaryen 123（`version_123-52-ge6f1c53a2`）は、上記SDKに同梱されたものを使った。旧WASMと同じ `mutable-globals` と `sign-ext` に揃えるため、追加の既定機能を明示的に無効にした。[上流puffソース](https://github.com/eshaz/wasm-audio-decoders/tree/8f2428c1cd96b54dab74836c8471ff75fe35cbee/src/common/src/puff)

```sh
clang --target=wasm32 -nostdlib -flto \
  -mno-nontrapping-fptoint -mno-bulk-memory -mno-reference-types \
  -mno-multivalue -mno-bulk-memory-opt \
  -Wl,--export=puff -Wl,--export=__heap_base -Wl,--no-entry -Wl,--lto-O3 \
  -Wl,--initial-memory=6291456 -Wl,-Map=puff.compat.linkmap \
  -Oz -DSLOW=1 -o puff.compat.raw.wasm puff.c
wasm-opt -lmu -O3 --reorder-functions --reorder-locals \
  --strip-producers --vacuum --converge puff.compat.raw.wasm -o puff.compat.wasm
```

同じレシピを再実行して同一SHA-256を確認した。旧版と同じexport（`memory`、`puff`、`__heap_base`）、メモリ初期容量、ヒープ開始位置を持ち、importは0件だった。リンクマップの内容は `puff.c` 由来のコードとデータだった。空入力、非圧縮ブロック、固定・動的Huffman、実際の内蔵Opus WASMの5ケースで旧版と同じ展開出力を得た。

`simple-yenc` 1.0.4の `dynamicEncode` で `puff.compat.wasm` をテンプレートリテラル用に符号化し、vendored JS内の最初の `String.raw` のWASM文字列だけを更新した。公開候補の `OpusDecoder.ready` まで実行し、WebAssemblyへ渡された二つのWASMをそれぞれ再ビルド品と照合した。

## 同一入力でのPCM比較

SHA-256が `c99690ebdac3630d1b191d336733dc18902739956ebcd00ec166b35fc9ea59d4` のローカルADM Ogg Opusで、旧版と公開候補を同じNode環境でデコードした。24トラック、122秒、各5,856,000フレーム、末尾補完312フレームで、全PCMサンプルが一致した。チャンネル順に連結したFloat32 PCMのSHA-256は双方 `db56c93ccc2afa4f7fe2eff6cba5da531fcb16bc7e85641fb1f13797cff18703` だった。試聴は未実施。
