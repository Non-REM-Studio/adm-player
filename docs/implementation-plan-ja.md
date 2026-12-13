# ADMPlayer.js 実装計画

作成日: 2026-10-02（日本時間）

SurroundWebPlayerのADM再生機能をJavaScriptライブラリとして分離するために作成した初期計画です。パーサーの由来は [ソース構成](../src/README.md) を参照してください。

## 2026-10-02 実装状況

段階1〜4を初期開発版として実装しました。単一bundle、全機能デモ、最小HTMLを作成し、Node 12件とChromeの実行検証に合格しています。現在のAPI契約は [API仕様](api-ja.md)、検証範囲は [検証記録](verification-ja.md)、未対応は [実装状態](status-ja.md) を優先してください。以下の初期計画を履歴として保持します。

## 完成形と範囲

利用サイトは `adm-player.min.js` 一本をHTMLまたはサイト側JSから読み込み、ADM BWF PCM / 独自ADM Ogg Opus proxyを検査・再生できます。Opus decoder/WASMを含み、追加のdecoder設定や実行時の外部取得を必須にしません。内部実装はES Modulesで分割し、ビルド時に結合します。

ライブラリ本体にStage、ボタン、固定DOM ID、グローバルなアプリstateを持ち込まず、複数インスタンスを独立して動かします。XML解析のDOMParser依存と、DOMに画面を追加・変更する副作用は区別します。Worker/Node対応は初期の保証範囲に含めず、必要時にXML parserの注入を検討します。

対象入力はRIFF/RF64 WAVE内のPCMと `axml` / `chna`、およびOpusTagsにADMを保持する `adm-opus-proxy-v1` です。proxy再生の初期条件はmapping family 255、identity mapping、uncoupled monoです。通常のOgg OpusをADM入力とみなさず、非ADM channel monitorを公開APIに含める範囲は実装時に明文化します。

初期の出力は既存のブラウザ内蔵HRTF PannerNode previewを維持します。extentは簡易spread、LFEは既存120Hz lowpass経由です。完全なADM適合、Dolby互換、自前HRIR品質を保証するものではありません。

## 公開APIの設計案

以下は当初の設計案です。実装済みのメソッドと返却値・イベントは [API仕様](api-ja.md) で確定しています。

```js
const metadata = await ADMPlayer.inspect(file); // AudioContextを作らない
const player = new ADMPlayer({ onProgress, onWarning });
await player.load(file, { signal });
await player.play();
player.stop();
await player.seek(30);
player.setVolume(0.8);
player.setListenerOrientation({ yaw: 15, pitch: 0 });
await player.dispose();
```

- `load` と `play` を分離し、load時に勝手に再生しない。ユーザー操作とAudioContext resumeの条件を明記する。
- 任意の外部AudioContext / destinationを受け付け、自前Contextと借用Contextの所有権を分ける。借用Contextはdisposeでcloseしない。
- 入力形式、duration、UID/track対応、timeline、警告、再生可否と理由、再生状態を取得できる入口を設ける。
- decodeだけを利用する入口も設ける。初期は既存AudioBuffer経路を保持でき、Float32配列出力への変更は別段階でもよい。
- load競合、中断、stop後の位置、seek、自然終了、再load、複数player、使い捨てsourceと再利用bufferの寿命を定義する。

## 実装段階

| 段階 | 実装 | 完了条件 |
|---|---|---|
| 1 | parserをES Module化し、DOM副作用を除去。Ogg解析とUID/chna対応を整理 | 画面・AudioContextなしで検査でき、既存入力の解析結果を保持 |
| 2 | demux、PCM/Opus decoder adapter、timelineを分離。進捗・中断・上限をAPI化 | track数、pre-skip、末尾長、gain、mappingの回帰検証に合格 |
| 3 | `ADMPlayer` にtransport・経路・volume・listener・disposeを実装 | 最小HTMLで操作でき、複数player・再loadで混線や資源残留がない |
| 4 | decoder/WASMを含む単一JSビルドと最小HTMLを作成 | 一つのscriptで起動し、追加decoder設定・取得が不要 |
| 5 | 元アプリのルートとdemoを共通ライブラリへ移行 | 既存UI、5.1順、LFE、診断、Stage、自動再生を保持 |
| 6 | Worker/AudioWorklet、streaming、自前HRIR/SOFA | 公開APIを保持して大容量・品質目標を検証 |

段階5は元リポジトリ側で別途行う作業です。今回のリポジトリ準備では元アプリを変更していません。

## 独立化時に解決する項目

- AudioContext時計を基準にAudioParamを予約・再予約し、描画ループから時刻同期を分離する。seek/stop時に予約を解除する。
- 現行上限（128 tracks、PCM展開3GiB、proxy展開768MiB）をAPI化する。展開量と総メモリ量は別で、入力全読込・packetコピー・WASMも考慮する。
- Oggのserial、sequence、CRC、chained/multiplexed stream、未完packetを検査し、対応・拒否条件を明示する。
- opus-decoder 0.7.11の内部オプション名依存をadapterへ隔離する。非ゼロOpusHead outputGain、pre-skip、末尾長を検証する。
- 自作コードはMIT。公開前にdecoder/WASMの通知・再配布条件、名称の重複を確認する。ビルドツールは必要最小限で選ぶ。

## 引き継いだ検証結果

ライブラリ化の事前検証として、2026-10-02にNode v24.6.0と実ファイル `SurroundDEMO_v1.opus` を使用し、Ogg/ADMタグ/chna復元と24出力のOpusデコードを検証しました。6,100 packets、5,856,000 frames、48kHz、122秒、全出力に非ゼロpeak、中断済みsignalの拒否を記録しています。

この結果はライブラリ化前に行ったUIなしのデコード検証です。DOMParserを与えていないためXML未解析で、ブラウザ再生・metadata同期・HRTF・聴感・seek・Worker・途中中断は未検証です。少量の末尾ゼロ補完を許す関数のため、全framesがdecoder出力とは保証しません。

検証用音源のSHA-256、入力条件、ローカルでの準備手順は [README](../README.md#デモ音源の準備) を参照してください。

## 受け入れ検証

ADM BWF PCMとproxyの両方について、ブラウザ名・版、入力条件、SHA-256を残し、単一JSの最小HTMLと既存ページを比較します。

- XML解析、UID/track対応、position/gain/extent、block境界とseek前後。
- 開始・停止・seek・自然終了・再load・途中中断・競合・複数player・dispose。
- 背景タブ同期、非ゼロOpusHead outputGain、メモリ上限、壊れたOgg、WASM起動・解放。
- 単一ファイルの取得、CSP/Blob URL、追加リソース要求、コンソールエラー。
- 元ページの5.1順、LFE、HRTF、Layout/Channels/Space/Master、診断、Stage、自動再生。

静的チェック、PCMデコード結果、ブラウザ動作、聴感を区別して報告します。
