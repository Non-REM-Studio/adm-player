import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { ADMPlayer } from '../src/index.js';
import { decodeAudio, readPcmSample } from '../src/adm-audio-decoder.js';
import { demuxOggOpus, oggCrc } from '../src/ogg-opus-demuxer.js';
import { decodeOpusPackets } from '../src/opus-decoder-adapter.js';
import { admTimelineStateAt } from '../src/adm-timeline.js';
import { audioPosition, spreadGains } from '../src/spatial.js';
import { pcmWave, FakeContext } from './fixtures.mjs';

test('single browser bundle exposes only ADMPlayer and requires no DOM at load', () => {
  const context = vm.createContext({ EventTarget, CustomEvent, Float32Array, Uint8Array, WebAssembly, TextDecoder, TextEncoder });
  vm.runInContext(readFileSync('dist/adm-player.min.js', 'utf8'), context);
  assert.equal(typeof context.ADMPlayer, 'function');
  assert.equal(context.ADMFileParser, undefined); assert.equal(context['opus-decoder'], undefined);
});
test('PCM inspect/decode works without AudioContext for every supported bit depth', async () => {
  for (const [tag, bits] of [[1, 8], [1, 16], [1, 24], [1, 32], [3, 32]]) {
    const blob = pcmWave({ tag, bits });
    const result = await ADMPlayer.decode(blob);
    assert.equal(result.channelData.length, 2); assert.equal(result.duration, 0.1);
    for (const peak of result.peaks) assert.ok(peak > 0.19 && peak < 0.21);
  }
});
test('PCM sign, non-finite float, truncation, limits and abort are handled', async () => {
  assert.equal(readPcmSample(new DataView(Uint8Array.of(0, 0, 128).buffer), 0, 1, 3), -1);
  const floats = new Float32Array([NaN]); assert.equal(readPcmSample(new DataView(floats.buffer), 0, 3, 4), 0);
  const blob = pcmWave(); const metadata = await ADMPlayer.inspect(blob);
  await assert.rejects(() => decodeAudio(blob, metadata, { maxDecodedBytes: 1 }), /exceeds limit/);
  await assert.rejects(() => decodeAudio(blob, metadata, { maxTracks: 1 }), /Track count/);
  await assert.rejects(() => decodeAudio(blob.slice(0, blob.size - 3), metadata), /Truncated/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(() => ADMPlayer.inspect(blob, { signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(() => ADMPlayer.decode(blob, { onProgress() { controller.abort(); }, signal: controller.signal }), { name: 'AbortError' });
});
test('RF64 ds64 restores extended PCM data size', async () => {
  const original = new Uint8Array(await pcmWave({ channels: 1 }).arrayBuffer());
  const result = new Uint8Array(original.length + 36), view = new DataView(result.buffer), encoder = new TextEncoder();
  result.set(original.subarray(0, 12)); result.set(encoder.encode('RF64')); view.setUint32(4, 0xffffffff, true);
  result.set(encoder.encode('ds64'), 12); view.setUint32(16, 28, true);
  view.setBigUint64(20, BigInt(result.length - 8), true); view.setBigUint64(28, BigInt(original.length - 44), true);
  view.setBigUint64(36, 4800n, true); view.setUint32(44, 0, true); result.set(original.subarray(12), 48);
  view.setUint32(76, 0xffffffff, true);
  const decoded = await ADMPlayer.decode(new Blob([result])); assert.equal(decoded.metadata.container, 'RF64');
  assert.equal(decoded.duration, 0.1); assert.ok(decoded.peaks[0] > 0.19);
});
test('transport keeps seek/pause position, stops at zero, cancels reservations and releases owned buffers', async () => {
  const context = new FakeContext(), player = new ADMPlayer({ audioContext: context });
  await player.load(pcmWave({ frames: 48000 })); assert.equal(player.state, 'ready'); assert.equal(context.state, 'suspended');
  await player.seek(0.4); await player.play();
  assert.equal(player.currentTime, 0.4); context.currentTime = player._startedAt + 0.1;
  assert.ok(Math.abs(player.currentTime - 0.5) < 0.001);
  player.pause(); const held = player.currentTime; context.currentTime += 1; assert.equal(player.currentTime, held);
  assert.equal(player._sources.length, 0); assert.equal(player._routes.length, 0);
  await player.seek(0.7); assert.equal(player.currentTime, 0.7);
  player.stop(); assert.equal(player.currentTime, 0); assert.equal(player.state, 'ready');
  await player.dispose(); assert.equal(player.state, 'disposed'); assert.equal(context.closeCalls, 0);
  assert.equal(player._buffers.length, 0); assert.throws(() => player.stop(), /disposed/);
});
test('instances on a borrowed context stay independent; destination-only context is borrowed', async () => {
  const context = new FakeContext(), a = new ADMPlayer({ audioContext: context }), b = new ADMPlayer({ audioContext: context });
  await Promise.all([a.load(pcmWave()), b.load(pcmWave({ channels: 1 }))]);
  a.setVolume(0.3); a.setListenerOrientation({ yaw: 45 });
  assert.equal(b.volume, 0.85); assert.equal(b.orientation.yaw, 0); assert.equal(b.channels.length, 1);
  await a.dispose(); await b.play(); assert.equal(b.state, 'playing'); assert.equal(context.closeCalls, 0);
  await b.dispose();
  const c = new ADMPlayer({ destination: context.destination });
  await c.load(pcmWave()); assert.equal(c.audioContext, context); await c.dispose(); assert.equal(context.closeCalls, 0);
});
test('superseded loads, mid-decode cancellation and dispose during load do not resurrect state', async () => {
  const player = new ADMPlayer({ audioContext: new FakeContext() });
  const first = player.load(pcmWave({ frames: 200000 })).catch(error => error.name);
  const second = player.load(pcmWave({ channels: 1 }));
  assert.equal(await first, 'AbortError'); await second; assert.equal(player.channels.length, 1);
  const pending = player.load(pcmWave({ frames: 200000 })).catch(error => error.name); player.cancelLoad();
  assert.equal(await pending, 'AbortError'); assert.equal(player.state, 'empty');
  const disposed = player.load(pcmWave()).catch(error => error.name); await player.dispose();
  assert.equal(await disposed, 'AbortError'); assert.equal(player.state, 'disposed');
});
test('play awaiting resume cannot restart after stop/dispose', async () => {
  const context = new FakeContext(), player = new ADMPlayer({ audioContext: context });
  await player.load(pcmWave()); let resume;
  context.resume = () => new Promise(resolve => { resume = resolve; });
  const playing = player.play(); player.stop(); resume(); await playing; assert.equal(player._sources.length, 0);
  const pending = player.play(); await player.dispose(); resume(); await pending; assert.equal(player.state, 'disposed');
});
test('natural end does not respond to obsolete source end events', async () => {
  const player = new ADMPlayer({ audioContext: new FakeContext() }); await player.load(pcmWave()); await player.play();
  const obsolete = player._sources[0].onended; player.stop(); obsolete(); assert.equal(player.state, 'ready');
  await player.play(); player._sources[0].onended(); assert.equal(player.state, 'ended'); assert.equal(player.currentTime, player.duration); await player.dispose();
});
test('timeline evaluates wraparound, backwards seeks, gain, extent and jump interpolation', () => {
  const channel = { admTimeline: [
    { start: 0, end: 1, position: { azimuth: 170, elevation: 0, distance: 1 }, gain: 1, extent: { width: 0 } },
    { start: 1, end: 2, position: { azimuth: -170, elevation: 20, distance: 2 }, gain: 0.5, extent: { width: 100 } },
    { start: 2, jumpPosition: true, interpolationLength: 0.5, position: { azimuth: 0, elevation: 0, distance: 1 }, gain: 1, extent: { width: 0 } },
  ] };
  const mid = admTimelineStateAt(channel, 0.5); assert.equal(mid.position.azimuth, 180); assert.equal(mid.gain, 0.75); assert.equal(mid.extent.width, 50);
  assert.equal(admTimelineStateAt(channel, 2.25).gain, 0.75); assert.equal(admTimelineStateAt(channel, 0).position.azimuth, 170);
});
test('spatial coordinates, independent orientation and spread power preserve existing geometry', () => {
  const point = audioPosition({ azimuth: 90, elevation: 0, distance: 1 }, { yaw: 90, pitch: 0 });
  assert.ok(Math.abs(point.x) < 1e-8); assert.ok(Math.abs(point.z + 1) < 1e-8);
  const gains = spreadGains({ extent: { width: 180 } }); assert.ok(Math.abs(gains.center ** 2 + 2 * gains.side ** 2 - 1) < 1e-8);
});

const sample = 'examples/demo/assets/SurroundDEMO_v1.opus';
test('real demo Ogg CRC/sequence/truncation and Opus pre-skip/gain adapter regression', { skip: !existsSync(sample) }, async () => {
  const bytes = readFileSync(sample), file = new Blob([bytes]);
  const info = await ADMPlayer.inspect(file);
  const demux = await demuxOggOpus(file); assert.equal(demux.audioPackets.length, 6100); assert.equal(demux.lastGranule - info.format.preSkip, 5856000);
  const corrupted = bytes.slice(); corrupted[30] ^= 1; await assert.rejects(() => demuxOggOpus(new Blob([corrupted])), /CRC/);
  const sequence = bytes.slice(); sequence.writeUInt32LE(4, 18); sequence.writeUInt32LE(oggCrc(sequence.subarray(0, 27 + sequence[26] + sequence.subarray(27, 27 + sequence[26]).reduce((a, b) => a + b, 0))), 22);
  await assert.rejects(() => demuxOggOpus(new Blob([sequence])), /sequence/);
  await assert.rejects(() => demuxOggOpus(file.slice(0, file.size - 1)), /Truncated/);
  const packets = demux.audioPackets.slice(0, 8), frames = 8 * 960 - info.format.preSkip;
  const a = Array.from({ length: 24 }, () => new Float32Array(frames)), b = a.map(() => new Float32Array(frames));
  const first = await decodeOpusPackets(packets, { ...info.format, outputGain: 0 }, a);
  const gain = await decodeOpusPackets(packets, { ...info.format, outputGain: 1536 }, b);
  const ratio = 10 ** (6 / 20);
  assert.equal(first.paddedFrames, 0); assert.equal(gain.paddedFrames, 0);
  for (let ch = 0; ch < 24; ch++) for (let i = 0; i < frames; i += 127) assert.ok(Math.abs(b[ch][i] - a[ch][i] * ratio) < 1e-6);
});
