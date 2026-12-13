# ADMPlayer API

対象: `0.1.0-dev`。`File` または `Blob` を入力に使います。ブラウザglobalは `ADMPlayer` のみ、ESM bundleでは同クラスと低レベル関数をexportします。

## 静的入口

| API | 返却値・用途 |
|---|---|
| `await ADMPlayer.inspect(file, { signal })` | 入力形式、format、ADM XML/chna、monitorChannels/timeline、warnings、playbackSupport。AudioContextを作らない |
| `await ADMPlayer.decode(file, options)` | `{ metadata, channelData, sampleRate, duration, peaks, paddedFrames, mode }`。channelDataはtrack別Float32Array。AudioContextを作らない |
| `ADMPlayer.parseAdmXml(text, warnings = [])` | XML文字列からADM情報を解析。warnings配列へ警告を追加。DOMParserが必要 |
| `ADMPlayer.layouts` / `.version` | PCMレイアウト案と開発版番号 |

`inspect` はヘッダ・メタデータの検査です。音声全体のCRC/末尾確認や再生品質を保証しません。`decode` は生のtrack順を返し、Web Audio側のUID対応による配置は行いません。

decodeのoptionsは `signal`, `onProgress`, `maxTracks`（既定128）, `maxDecodedBytes`（既定PCM 3GiB / proxy 768MiB）、任意の検査済み `metadata` です。上限はFloat32配列に対するもので、入力・packet・WASM・XMLの総メモリ上限ではありません。

## インスタンス

```js
const player = new ADMPlayer({
  audioContext,                 // 任意。省略時はload後に生成
  destination,                  // 任意。指定ノードのcontextも借用可能
  volume: 0.85,
  maxTracks: 128,
  maxDecodedBytes: 768 * 1024 ** 2, // 任意。PCMにも共通適用
  onProgress: progress => {},
  onWarning: warning => {},
  onStateChange: change => {},
});
```

| API | 契約 |
|---|---|
| `await load(file, { signal })` | 既存再生を停止して資源を外し、新しい入力を検査・展開・準備。返却はmetadata。自動再生しない |
| `cancelLoad()` | 処理中のloadを中断。loadのPromiseはAbortErrorでreject |
| `await play({ offset = currentTime })` | AudioContextをresumeして、全mono sourceを同じ時刻に開始 |
| `pause()` | 現在位置を保持してsource/routeを解放。resume待ちのplayも取消 |
| `stop()` | source/routeを解放して位置を0へ戻す。準備中なら中断 |
| `await seek(seconds)` | 0〜durationへclamp。再生中ならその位置でsourceを作り直して継続。停止・pause中なら再生しない |
| `setVolume(value)` | 0〜4のmaster gain。入力はlinear gain |
| `setListenerOrientation({ yaw, pitch })` | degrees。yawを正規化し、pitchは±60°。インスタンス自身の音場を回転 |
| `setSpaceMode('2d' / '3d')` | 2Dでは再生時のelevationを0にする。metadata自体は保持 |
| `await setLayout(name)` | 非ADM PCMのみ。decoded track数と一致するpresetを適用。ADM配置の上書きは拒否 |
| `getSceneAt(seconds)` | 指定時刻のtrack位置・gain・extentとUID情報を取得。音声操作はしない |
| `getLevels()` | `{ master, channels }`。出力と各routeの瞬間peak。停止中のchannelsは空配列 |
| `await dispose()` | 準備・再生を中断し、buffer/route/masterを解放。自前Contextをclose。何度呼んでもよい |

`state`, `metadata`, `duration`, `currentTime`, `volume`, `orientation`, `spaceMode`, `channels`, `diagnostics` をgetterで提供します。channelsはcurrentTimeで評価したsceneです。diagnosticsにはcontextState、mode、track数、decodedPeak、paddedFrames、所有権等を含みます。

sceneには実際の経路に対応する `outputMode: 'spatial' / 'non-directional'` を含めます。非方向出力でもazimuth/elevation/distanceはADMの元値を保持します。可視化ではnon-directionalを方向・距離のない別枠へ表示し、元値を実際の再生位置として表示しないでください。

metadata/timelineは検査結果で、呼び出し側で変更しないでください。dispose後はgetter以外の操作を拒否します。再利用するには新しいインスタンスを作成します。

## 状態と寿命

状態は `empty → loading → ready → playing`、操作により `paused` / `ended`、失敗時に `error`、最終解放で `disposed` です。自然終了ではcurrentTimeをdurationにし、stopでは0に戻します。endedのままplayするとduration位置なので、最初から再生するには `play({ offset: 0 })` を呼びます。

loadが競合した場合、前のloadをAbortErrorで拒否して後の入力を採用します。失敗・中断したloadは前の入力を保持しません。新しいloadで破棄したAudioBufferは外部参照を除いて解放対象になります。

借用AudioContextはdisposeでcloseせず、共有listenerも変更しません。向きはインスタンスのsource位置へ逆回転を適用して、複数player間の干渉を避けます。外部Contextのlistenerが既に独自設定されている場合、その上に回転した音場が入力されます。

AudioBufferSourceNodeは再利用しません。play/seekごとに作成し、pause/stop/load/dispose時にstop・disconnectします。AudioParam予約も解除します。

## イベント

EventTargetなので `player.addEventListener(type, event => ...)` を使用できます。内容は `event.detail` です。

| type | detail |
|---|---|
| `progress` | `{ phase: 'demux' / 'decode' / 'ready', fraction: 0..1 }` |
| `warning` | `{ message }`。generic位置の警告や末尾ゼロ補完など |
| `statechange` | `{ state, currentTime }` |
| `loaded` | `{ metadata, duration }` |
| `seek` | `{ currentTime }` |
| `ended` | `{}` |

constructorの `onProgress` / `onWarning` / `onStateChange` は同じdetailを受け取る便利なcallbackです。

## 同期と対応不能

position/gain/extentを50Hzで評価し、再生区間全体のAudioParam曲線をAudioContext時計へ予約します。UIのrequestAnimationFrameやタイマーを使って同期しません。seek/向き/Space切替では予約を再構築します。評価間隔による最大約20msの近似があり、厳密なADMレンダー適合ではありません。

proxy条件不一致、XML/chna不成立、track重複・未対応、上限超過、Ogg破損、codec未対応は理由付きErrorです。unsupported metadata typeや標準位置が得られない場合はparserの警告を返します。警告付きgeneric配置を正しいADM位置として扱わないでください。

Oggの再生ではCRC/sequence/serial/continuation/BOS/EOSを検査し、chained/multiplexed streamsと未完packetを拒否します。gzip metadataは各展開JSONを32MiBに制限します。処理中のsignal確認を行いますが、同期的XML解析やWASMの1 packet処理を途中で割り込むものではありません。
