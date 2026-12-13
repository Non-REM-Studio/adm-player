import { OpusDecoder } from './opus-decoder-vendor.js';
import { throwIfAborted, yieldTask } from './ogg-opus-demuxer.js';

export async function decodeOpusPackets(audioPackets, format, outputs, { signal, onProgress } = {}) {
  const channels = outputs.length;
  const mapping = Array.from(format.channelMapping);
  // The preserved 0.7.11 UMD build mangles option names. Keep this dependency here.
  const decoder = new OpusDecoder({
    forceStereo: false, sampleRate: 48000, channels, preSkip: format.preSkip,
    streamCount: format.streamCount, coupledStreamCount: format.coupledStreamCount, channelMappingTable: mapping,
    Pi: false, Wi: channels, Ti: format.streamCount, xi: format.coupledStreamCount, gi: mapping, zi: format.preSkip,
  });
  const peaks = new Float32Array(channels);
  const gain = 10 ** ((format.outputGain || 0) / (256 * 20));
  let written = 0;
  try {
    await decoder.ready;
    for (let p = 0; p < audioPackets.length; p++) {
      throwIfAborted(signal);
      const decoded = decoder.decodeFrame(audioPackets[p]);
      if (decoded.errors?.length) throw new Error(`Opus packet ${p}: ${decoded.errors[0].message}`);
      if (decoded.channelData.length !== channels) throw new Error('Opus channel count mismatch.');
      const count = Math.min(decoded.samplesDecoded, outputs[0].length - written);
      for (let ch = 0; ch < channels; ch++) {
        const input = decoded.channelData[ch];
        if (input.length < count) throw new Error('Truncated decoded Opus channel.');
        for (let i = 0; i < count; i++) {
          const value = input[i] * gain;
          outputs[ch][written + i] = value;
          peaks[ch] = Math.max(peaks[ch], Math.abs(value));
        }
      }
      written += count;
      if (p % 64 === 0) {
        onProgress?.({ phase: 'decode', fraction: p / audioPackets.length });
        await yieldTask();
      }
    }
  } finally { decoder.free(); }
  const paddedFrames = outputs[0].length - written;
  if (paddedFrames > Math.max(format.preSkip, 960)) throw new Error(`Opus decode ended early (${paddedFrames} frames missing).`);
  throwIfAborted(signal);
  return { peaks, paddedFrames };
}
