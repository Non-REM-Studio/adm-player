# Non-REM ADM Player

ADM BWFとADMメタデータ付きOgg Opusを、WebサイトのUIから独立して検査・デコード・再生するJavaScriptライブラリです。独自のプレーヤーや音場の可視化を作るWeb開発者向けです。

Non-REM Studioが独立して開発したプレビュー用ライブラリです。ITU・EBUによる承認・認証は受けていません。開発版 `0.1.0-dev` はこのリポジトリからビルドできます。実装済み・未対応の区分は [実装状態](docs/status-ja.md) を参照してください。

## 主な機能

- `ADMPlayer.inspect` / `decode`: AudioContextを作らずにメタデータを検査、または各TrackのFloat32 PCMを取得。
- `load` / `play` / `pause` / `stop` / `seek`: 準備と再生を分離。`load`は自動再生せず、準備中断・競合・自然終了・資源解放を扱います。
- Web AudioのHRTF、gain、簡易extent、LFEの120Hz lowpassによる非方向出力。
- volume、listenerのyaw/pitch、2D/3D、非ADM PCMのレイアウト、時刻別scene、レベル取得。
- Opus decoderとWASMを含む単一JS。実行時に別のdecoderやWASMを取得する必要はありません。

ライブラリは特定のUIやDOM IDに依存しません。音源とメタデータはブラウザ内で処理します。全機能デモはローカル音源の選択と、同じサーバー上のデモOGGの読み込みを提供します。

## セットアップ・クイックスタート

ビルドとNodeテストには **Node.js 24以降とnpm**、同梱のHTTPサーバーには **Python 3** が必要です。リポジトリのルートで実行します。

```sh
npm ci
npm run build
npm run serve
```

ビルドで以下を生成します。`dist/`はGitに含めません。

| ファイル | 用途 |
|---|---|
| `dist/adm-player.min.js` | `<script>`で読み込む単一JS。公開globalは`ADMPlayer` |
| `dist/adm-player.mjs` | ES Modules用の単一JS。`ADMPlayer`と低レベル関数をexport |

HTTPサーバーは `127.0.0.1:8088` で起動します。

- [全機能デモ](http://127.0.0.1:8088/examples/demo/): 音源選択、transport、volume、向き、2D/3D、PCM layout、空間図、Trackメーター、Metadata、デコードのみ、中断、dispose。
- [最小HTML](http://127.0.0.1:8088/examples/minimal.html): ライブラリ一本と最小の操作UI。
- [ブラウザ検証](http://127.0.0.1:8088/tests/browser.html): デモOGGと人工ADM BWFを使う検証ページ。

### デモ音源の準備

全機能デモと最小HTMLは「ファイルを選ぶ」から手元の対応音源を再生できます。検証用の `SurroundDEMO_v1.opus` を別途持っている場合は、そのファイルのパスを指定してデモ用に準備できます。

```sh
npm run demo:prepare -- "./SurroundDEMO_v1.opus"
```

スクリプトはSHA-256を検査し、`examples/demo/assets/SurroundDEMO_v1.opus`へコピーします。期待値は `c99690ebdac3630d1b191d336733dc18902739956ebcd00ec166b35fc9ea59d4`。入力は独自 `adm-opus-proxy-v1` の24 mono tracks、48kHz、122秒です。音源はGitの無視対象です。

デモページは初期表示でこの音源を準備しますが、再生ボタンを押すまで再生しません。音源がない場合は読込エラーが出ますが、「ファイルを選ぶ」から手元の対応音源を使えます。ブラウザ検証の全項目を実行するには上記デモOGGが必要です。

## 利用例

生成した `adm-player.min.js` を以下のHTMLと同じ場所に置き、HTTPで開きます。ファイル選択で準備し、再生ボタンで開始します。

```html
<input id="audioFile" type="file" accept=".wav,.bwf,.ogg,.opus">
<button id="play" disabled>再生</button>
<button id="stop" disabled>停止</button>
<output id="message">音源を選択してください</output>
<script src="adm-player.min.js"></script>
<script>
  const fileInput = document.getElementById('audioFile');
  const playButton = document.getElementById('play');
  const stopButton = document.getElementById('stop');
  const message = document.getElementById('message');
  const player = new ADMPlayer({
    onWarning: warning => console.warn(warning.message),
  });

  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    if (!file) return;
    playButton.disabled = stopButton.disabled = true;
    try {
      await player.load(file); // 準備のみ。自動再生しない
      message.textContent = `${player.channels.length} tracks / ${player.duration}s`;
      playButton.disabled = stopButton.disabled = false;
    } catch (error) { message.textContent = error.message; }
  };
  playButton.onclick = async () => {
    try {
      await player.play({ offset: player.state === 'ended' ? 0 : player.currentTime });
    } catch (error) { message.textContent = error.message; }
  };
  stopButton.onclick = () => player.stop();
</script>
```

ES Modulesでは `import { ADMPlayer } from './adm-player.mjs'` を使います。

```js
const metadata = await ADMPlayer.inspect(file); // AudioContextなし
const decoded = await ADMPlayer.decode(file);  // Track別Float32Array
// decoded.channelData, decoded.sampleRate, decoded.duration

player.pause();
await player.seek(30);
player.setVolume(0.8);
player.setListenerOrientation({ yaw: 15, pitch: 0 });
player.setSpaceMode('2d');
const scene = player.getSceneAt(30);
const levels = player.getLevels();
await player.dispose();
```

追加操作の例は、準備済みの`player`と選択済みの`file`を使います。借用AudioContextは`dispose`でcloseしません。`channels`やsceneの`outputMode`は`spatial`または`non-directional`で、元座標を保持しながら非方向出力を別枠に表示できます。引数、返却値、イベント、中断、所有権は [API仕様](docs/api-ja.md) を参照してください。

## 対応範囲と制限

| 入力 | 対応範囲 |
|---|---|
| ADM BWF PCM | RIFF/RF64/BW64、integer 8/16/24/32-bit、float32。`axml` / `chna`からUIDとTrackの対応を解決 |
| ADM Ogg Opus | 独自`adm-opus-proxy-v1`、mapping family 255、identity mapping、uncoupled mono。任意のADM入りOggや一般のOgg Opusは対象外 |
| 非ADM PCM WAVE | 上記PCM形式のchannel monitor。チャンネルマスク、または1/2/6/8/10/12ch presetを使用 |

- 出力はWeb AudioによるADMプレビューです。extentは簡易spreadです。完全なADM適合やDolby互換・認証は主張しません。標準位置を読めない場合はgeneric配置の警告を返します。
- 音声全体をメモリへ展開します。既定上限は128 tracks、Float32 PCM配列3GiB／Opus proxy配列768MiBです。AudioBufferへのコピー、入力、WASM、XML等のメモリは別途必要です。
- position・gain・extentは50Hzで評価し、再生区間全体をAudioContext時計のAudioParam曲線へ予約します。描画ループから独立していますが、急な変化は約20ms間隔の近似です。
- DOMParser、DecompressionStream、WebAssembly、Web Audio等が必要です。Chrome 154で確認済みです。Safari/Firefox、聴感・音質、実納品BWF、背景・長時間再生は未検証です。
- Worker/AudioWorklet、streaming、自前HRIR/SOFA、その他のコーデック、NodeでのADM XML解析は未対応です。

## 開発・検証

```sh
npm run build
npm run check
npm test
```

`check`は第三者通知と内蔵デコーダーのSHA-256、JS構文、npmの公開防止設定を検査します。Nodeテストは12件です。デモ音源がない場合は実OGGの1件がskipになります。ブラウザ検証ページで実行できる検証と聴感評価は別です。

| 文書 | 内容 |
|---|---|
| [API仕様](docs/api-ja.md) | 公開操作・返却値・イベント・資源寿命 |
| [実装状態](docs/status-ja.md) | 実装済み・未対応・未検証 |
| [検証記録](docs/verification-ja.md) | Node・Chromeでの確認と限界 |
| [実装計画](docs/implementation-plan-ja.md) | 開発方針と今後の段階 |
| [ソース構成](src/README.md) | 各モジュールの責務 |

## ライセンス

ADMPlayer.jsの自作コードと文書は [MIT License](LICENSE) です。Copyright (c) 2026 Takayuki Noami / Non-REM Studio。

同梱する第三者コードにはそれぞれのライセンスが適用されます。出典・著作権表示・配布時の通知は [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) を参照してください。デモ音源や入力メディアへの利用許諾は、本リポジトリのMITライセンスに含まれません。パーサーの由来と著作表示は [ソース構成](src/README.md) を参照してください。

生成JSには本体のMIT本文と第三者通知を埋め込みます。内蔵WASMの来歴と確認範囲は [第三者通知](THIRD_PARTY_NOTICES.md) に記載しています。

`package.json` の `private: true` はnpmへの誤公開を防ぐ設定です。
