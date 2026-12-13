# 使用例

- [demo/index.html](demo/index.html): 全機能デモ。音声処理はすべて `ADMPlayer` の公開APIで行い、UI側にはAudioNodeやdecoder処理を持ちません。
- [minimal.html](minimal.html): `adm-player.min.js` 一本とインライン呼び出しによる最小例。

ルートで `npm run build` と `npm run serve` を実行し、`http://127.0.0.1:8088/examples/demo/` を開いて対応音源を選びます。検証用OGGを別途持っている場合は [デモ音源の準備](../README.md#デモ音源の準備) に従って指定できます。

初期表示ではデモを準備しますが、再生ボタンを押すまで音は出しません。「デコードのみ」は再生用playerを解放してからPCMを検査します。再度再生する場合は「再生用に準備」を押してください。
