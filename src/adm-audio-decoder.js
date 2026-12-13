import { demuxOggOpus, throwIfAborted, yieldTask } from './ogg-opus-demuxer.js';
import { decodeOpusPackets } from './opus-decoder-adapter.js';

export function playbackSupport(info) {
  const f = info.format;
  if (info.admProxy) {
    if (f.version > 15 || f.mappingFamily !== 255 || f.streamCount !== f.channelCount || f.coupledStreamCount !== 0 ||
        !f.channelMapping.every((value, i) => value === i) || f.channelMapping.length !== f.channelCount) {
      return { supported: false, reason: 'ADM proxy requires family 255, identity mapping, uncoupled mono streams.' };
    }
    if (!info.adm || !info.chna) return { supported: false, reason: 'ADM proxy XML / chna could not be restored.' };
    return { supported: true, mode: 'adm-opus' };
  }
  if (info.kind === 'wave') {
    const size = f?.blockAlign / f?.channelCount;
    if (!info.chunks?.data || !f?.sampleRate || !Number.isInteger(size) ||
        !(f.formatTag === 1 && [1, 2, 3, 4].includes(size) || f.formatTag === 3 && size === 4)) {
      return { supported: false, reason: 'Only 8/16/24/32-bit PCM or float32 WAVE is supported.' };
    }
    if (info.isAdmBwf && (!info.adm || !info.chna)) return { supported: false, reason: 'ADM XML / chna is missing or unreadable.' };
    return { supported: true, mode: info.isAdmBwf ? 'adm-pcm' : 'pcm-monitor' };
  }
  return { supported: false, reason: 'Use ADM BWF PCM, PCM WAVE or adm-opus-proxy-v1.' };
}

export async function decodeAudio(file, info, options = {}) {
  const { signal, onProgress, maxTracks = 128 } = options;
  throwIfAborted(signal);
  const support = playbackSupport(info);
  if (!support.supported) throw new Error(support.reason);
  const format = info.format, count = format.channelCount;
  if (!Number.isInteger(count) || count < 1 || count > maxTracks) throw new Error(`Track count exceeds limit ${maxTracks}.`);
  let packets, frames;
  if (support.mode === 'adm-opus') {
    const demux = await demuxOggOpus(file, options);
    packets = demux.audioPackets;
    frames = demux.lastGranule - format.preSkip;
  } else frames = Math.floor(info.chunks.data.size / format.blockAlign);
  const bytes = frames * count * 4;
  const limit = options.maxDecodedBytes ?? (support.mode === 'adm-opus' ? 768 * 1024 ** 2 : 3 * 1024 ** 3);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('maxDecodedBytes must be a positive safe integer.');
  if (!Number.isSafeInteger(frames) || frames < 1 || bytes > limit) throw new Error(`Decoded PCM allocation (${bytes} bytes) exceeds limit (${limit}) or is empty.`);
  const channelData = Array.from({ length: count }, () => new Float32Array(frames));
  let peaks = new Float32Array(count), paddedFrames = 0;
  if (packets) ({ peaks, paddedFrames } = await decodeOpusPackets(packets, format, channelData, options));
  else {
    const bytesPerSample = format.blockAlign / count;
    for (let start = 0; start < frames; start += 65536) {
      throwIfAborted(signal);
      const size = Math.min(65536, frames - start);
      const at = info.chunks.data.dataOffset + start * format.blockAlign;
      const data = await file.slice(at, at + size * format.blockAlign).arrayBuffer();
      if (data.byteLength !== size * format.blockAlign) throw new Error('Truncated PCM data.');
      const view = new DataView(data);
      for (let i = 0; i < size; i++) for (let ch = 0; ch < count; ch++) {
        const value = readPcmSample(view, i * format.blockAlign + ch * bytesPerSample, format.formatTag, bytesPerSample);
        channelData[ch][start + i] = value;
        peaks[ch] = Math.max(peaks[ch], Math.abs(value));
      }
      onProgress?.({ phase: 'decode', fraction: (start + size) / frames });
      await yieldTask();
    }
  }
  throwIfAborted(signal);
  return { channelData, sampleRate: format.sampleRate, duration: frames / format.sampleRate, peaks, paddedFrames, mode: support.mode };
}

export function readPcmSample(view, at, tag, bytes) {
  if (tag === 3) { const value = view.getFloat32(at, true); return Number.isFinite(value) ? Math.min(1, Math.max(-1, value)) : 0; }
  if (bytes === 1) return (view.getUint8(at) - 128) / 128;
  if (bytes === 2) return view.getInt16(at, true) / 32768;
  if (bytes === 3) { const value = view.getUint8(at) | view.getUint8(at + 1) << 8 | view.getUint8(at + 2) << 16; return (value & 0x800000 ? value | 0xff000000 : value) / 8388608; }
  return view.getInt32(at, true) / 2147483648;
}
