export function pcmWave({ channels = 2, frames = 4800, sampleRate = 48000, tag = 1, bits = 16, xml, chna } = {}) {
  const fmt = new Uint8Array(16), view = new DataView(fmt.buffer), bytes = bits / 8;
  view.setUint16(0, tag, true); view.setUint16(2, channels, true); view.setUint32(4, sampleRate, true);
  view.setUint32(8, sampleRate * channels * bytes, true); view.setUint16(12, channels * bytes, true); view.setUint16(14, bits, true);
  const data = new Uint8Array(frames * channels * bytes), samples = new DataView(data.buffer);
  for (let i = 0; i < frames; i++) for (let ch = 0; ch < channels; ch++) {
    const value = 0.2 * Math.sin(i / sampleRate * 2 * Math.PI * (220 + ch * 110));
    const at = (i * channels + ch) * bytes;
    if (tag === 3) samples.setFloat32(at, value, true);
    else if (bytes === 1) samples.setUint8(at, Math.round(value * 127 + 128));
    else if (bytes === 2) samples.setInt16(at, Math.round(value * 32767), true);
    else if (bytes === 3) { const value24 = Math.round(value * 8388607); data[at] = value24 & 255; data[at + 1] = value24 >> 8 & 255; data[at + 2] = value24 >> 16 & 255; }
    else samples.setInt32(at, Math.round(value * 2147483647), true);
  }
  const entries = [['fmt ', fmt], ...(xml ? [['axml', new TextEncoder().encode(xml)]] : []), ...(chna ? [['chna', chna]] : []), ['data', data]];
  const size = 12 + entries.reduce((total, [, bytes]) => total + 8 + bytes.length + bytes.length % 2, 0);
  const result = new Uint8Array(size), out = new DataView(result.buffer), encoder = new TextEncoder();
  result.set(encoder.encode('RIFF')); out.setUint32(4, size - 8, true); result.set(encoder.encode('WAVE'), 8);
  let offset = 12;
  for (const [id, bytes] of entries) { result.set(encoder.encode(id), offset); out.setUint32(offset + 4, bytes.length, true); result.set(bytes, offset + 8); offset += 8 + bytes.length + bytes.length % 2; }
  return new Blob([result], { type: 'audio/wav' });
}

export class FakeParam {
  value = 0; events = [];
  cancelScheduledValues(time) { this.events.push(['cancel', time]); }
  setValueAtTime(value, time) { this.value = value; this.events.push(['value', time]); }
  setTargetAtTime(value, time) { this.value = value; this.events.push(['target', time]); }
  setValueCurveAtTime(values, time, duration) { this.value = values[0]; this.events.push(['curve', time, duration]); }
}
export class FakeNode {
  gain = new FakeParam(); frequency = new FakeParam(); Q = new FakeParam();
  positionX = new FakeParam(); positionY = new FakeParam(); positionZ = new FakeParam();
  fftSize = 2048; connections = [];
  connect(node) { this.connections.push(node); return node; }
  disconnect() { this.connections = []; }
  getFloatTimeDomainData(data) { data.fill(0); }
  start(at, offset) { this.startArgs = [at, offset]; }
  stop() { this.stopped = true; }
}
export class FakeContext {
  state = 'suspended'; currentTime = 0; destination = new FakeNode(); closeCalls = 0;
  constructor() { this.destination.context = this; }
  createGain() { return new FakeNode(); }
  createAnalyser() { return new FakeNode(); }
  createPanner() { return new FakeNode(); }
  createBiquadFilter() { return new FakeNode(); }
  createBufferSource() { return new FakeNode(); }
  createBuffer(channels, frames, sampleRate) { return { length: frames, sampleRate, duration: frames / sampleRate, copyToChannel(data) { this.data = data.slice(); } }; }
  async resume() { this.state = 'running'; }
  async close() { this.state = 'closed'; this.closeCalls++; }
}
