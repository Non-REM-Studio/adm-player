# 検証

`npm run build` 後に `npm test` でNodeの自動テストを実行します。入力fixtureは小さい人工PCMを生成し、実デモOGGが手元にあればOpus回帰テストも実行します。音声がない場合、その1件だけskipを明示します。

検証対象は単一bundleの公開、PCM bit depth/RF64、上限・破損・中断、transport状態、load/resume競合、所有権・複数インスタンス、timelineのseek/wrap/jump/gain/extent、空間座標、実OGGのCRC/sequence/末尾とOpus gainです。FakeContextを使うNode項目はブラウザ再生証拠ではありません。

実ブラウザでは `http://127.0.0.1:8088/tests/browser.html` を開き「検証を実行」を押します。[デモ音源の準備](../README.md#デモ音源の準備) に従って、検証用OGGのパスを指定してください。実OGGと人工ADM BWFを使い、XML/UID/chna、非ゼロWeb Audio出力、AudioParam、操作、PCM 5.1/LFE、競合、中断、複数player、disposeを確認します。

結果は [検証記録](../docs/verification-ja.md) と [JSON](../docs/verification/browser-2026-10-02.json) に保存しています。聴感は自動テストに含まれません。
