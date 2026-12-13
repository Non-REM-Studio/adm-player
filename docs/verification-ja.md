# 検証記録

実施日: 2026-10-02（日本時間）。開発版 `0.1.0-dev`。

## 静的・Node検証

- `npm run build`: IIFEとESMの各単一bundleを生成し、external importsがないことを確認。
- 当時の `npm run check`: 元アプリの参照ファイル10件のSHA-256、JS構文、npmの公開防止設定を検証。
- `npm test`: 12件合格、失敗・skipとも0。Node v24.6.0。
- `git diff --check`: 合格。

12件はbundleの公開/副作用、全PCM bit depth、符号/float/上限/破損/abort、RF64、transport、複数instance/Context所有権、load/dispose競合、resume待ち取消、自然終了、timeline、空間座標、実OGG/Opus回帰です。FakeContextの項目は状態契約の検証で、実音声出力とは区別します。

実OGG回帰では6,100 packetsと5,856,000 framesを確認し、CRC破損・sequence違反・末尾欠損の拒否、pre-skip、非ゼロoutputGain（+6dB）の処理を検証しました。PCM/RF64は人工入力です。

## 実ブラウザ

Chrome 154.0.0.0 / macOS、ローカルHTTPで実行しました。[結果JSON](verification/browser-2026-10-02.json) を保存しています。再現は `tests/browser.html` の「検証を実行」です。

| 確認 | 結果 |
|---|---|
| 実OGGのXML/chna/UID | 24 tracks、21,429 blocks、parser警告なし |
| 実OGGデコード | 48kHz、122秒、peak 0.7380533218。既存結果と一致 |
| 末尾補完 | 312 frames。警告とdiagnosticsへ明示 |
| loadのみ | sourceを作らずready。自動再生なし |
| Web Audio再生 | 24 mono sources、非ゼロmaster出力を測定 |
| transportとcontrol | pause/seek/restart/stop/natural end、volume、yaw/pitch、2D/3Dに合格 |
| 人工ADM BWF | XML/chna、moving position/gain/extent、AudioParam曲線、自然終了に合格 |
| PCM | 5.1チャンネル順、LFE、layoutの切替に合格 |
| 複数player・所有権 | 個別volume/向き、借用・destination指定Context、dispose後も別instanceが動作 |
| 競合・中断・再利用 | OGG準備中断、PCM途中中断、load競合、再load、borrowed/owned disposeに合格 |

最小HTMLでも同じOGGの24tracks・122秒、再生の非ゼロ出力、seek/stopを確認しました。取得リソースはHTML、`adm-player.min.js`、音源だけで、別decoder/WASMの取得はありません。ブラウザ検証ページと最小HTMLのconsole error/warnは0でした。

デモのデスクトップ表示と幅390pxの表示、Track表・metadata/events切替、準備・操作UIを確認しました。ページ全体の横はみ出しとconsole error/warnはありません。聴感を含む承認結果ではありません。

## 非方向出力の表示変更（2026-10-02）

`channels.outputMode` を実際の音声経路と共通の判定から公開し、`non-directional` のTrackだけを空間図から外しました。別枠に「非方向出力 · 方向・距離なし」を表示し、Track表の座標・extentは「—」にしています。ADMの元座標はgetter、Metadataとツールチップに保持しています。

実OGGのTrack 4（LFE）で、元座標 azimuth -45° / elevation -35.26438968° / distance 1.73205081 の保持、別枠表示、他Trackの座標表示、LFEの予約パラメータがgainのみであることをChromeで確認しました。再生時のmaster peakは0.23151317、console error/warnは0でした。更新後の別枠と座標欄もブラウザの画面で確認しました。`npm run build`、`npm run check`、`npm test`（12件、失敗・skip 0）、`git diff --check` に合格しました。上記結果JSONはこの表示変更前の全体検証記録です。今回の再生確認も聴感の評価ではありません。

## レイアウト切替後のTrack表（2026-10-02）

非ADM PCMの `setLayout` 完了後にTrack表を再構築し、ラベルと「非方向出力」表示を更新します。ブラウザで人工6ch / 48kHz / 16-bit / 1秒 / WAVE_FORMAT_EXTENSIBLE / channel mask `0x7b`（L、R、LFE、Lb、Rb、Lcf）を選択し、`fiveOne` に切り替えて確認しました。Track 3はC・PCM・座標あり、Track 4はLFE・非方向出力・座標「—」に更新され、別枠も「4. LFE」と一致しています。console error/warnは0でした。`npm run check`、`npm test`（12件、失敗・skip 0）、`git diff --check` に合格しました。音声経路の変更はなく、今回の確認は表示更新が対象です。

## README・MITライセンス（2026-10-02）

自作コード・文書にMITを採用し、LICENSE、README、package.jsonとlockfileの表記を統一しました。MIT本文は保存済みdecoder通知および [OSIの標準本文](https://opensource.org/license/mit) と照合しています。第三者条件は独立レビューを行い、6つの追加通知と取得URL・SHA-256を保存しました。WASMのtoolchain版・libc/mathの対応確認は未完了で、THIRD_PARTY_NOTICES.mdに範囲を記録しています。

`npm run build`、`npm run check`、`npm test`（12件、失敗・skip 0）、`git diff --check` に合格しました。文書内のローカルリンク、README内HTMLのインラインJS構文、ライセンス原文のSHA-256、両bundleへの本体MIT・decoder・6通知の埋込みを確認しました。変更は文書・ライセンス表記・ビルド時コメントで、音声処理の本体とvendor bytesは同一です。今回ブラウザ再生・聴感の再検証は行っていません。上記ブラウザ結果JSONのbundle hashはライセンス更新前のものです。

## 公開候補の再検証（2026-12-13）

Nodeの12件が合格し、実OGGを使う1件も実行しました。headless Chrome 158.0.8127.108ではIIFE・ESMをそれぞれ読み込み、両方で10件の確認項目が合格しました。ESMの検証ではテスト開始前に `ADMPlayer` をESMのexportに差し替えました。24トラック・122秒の実音源での非ゼロWeb Audio出力、再生操作、中断・資源解放を含みます。[IIFEの実行結果](verification/browser-2026-12-13.json) · [ESMの実行結果](verification/browser-esm-2026-12-13.json)

Emscripten 4.0.7での再ビルド、リンクマップ、puff差し替え後の全PCM一致、通知の版の根拠は [WASM再ビルド記録](wasm-rebuild-ja.md) にあります。

## 残る確認

- 聴感・音質、およびSafari/Firefox等の他ブラウザ。
- 実納品ADM BWFでの比較（現状のBWF検証は人工fixture）。
- 長時間・背景タブ・モバイルでの音声安定性。AudioParam予約は描画から独立していますが、今回のタブ操作では実際の非表示状態を確認できず、背景動作の実測合格は主張しません。
- 厳密なADM適合・EARとの比較、streaming/Worker/AudioWorklet、自前HRIR/SOFA。
- npmの組織スコープと公開パッケージの検証。
