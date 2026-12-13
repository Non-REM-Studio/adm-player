// One logical Ogg Opus stream only. Reject chaining, multiplexing and corruption.
export function throwIfAborted(signal) { signal?.throwIfAborted(); }
export const yieldTask = () => new Promise(resolve => setTimeout(resolve, 0));

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let value = i << 24;
  for (let bit = 0; bit < 8; bit++) value = value & 0x80000000 ? (value << 1) ^ 0x04c11db7 : value << 1;
  return value >>> 0;
});
export function oggCrc(bytes) {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) {
    const byte = i >= 22 && i < 26 ? 0 : bytes[i];
    crc = (crc << 8) ^ crcTable[((crc >>> 24) ^ byte) & 255];
  }
  return crc >>> 0;
}
const signature = (bytes, value) => value.split('').every((char, i) => bytes[i] === char.charCodeAt(0));

export async function demuxOggOpus(file, { signal, onProgress } = {}) {
  throwIfAborted(signal);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const audioPackets = [];
  let offset = 0, serial, sequence = 0, lastGranule = 0, eos = false;
  let parts = [], packetSize = 0, packetIndex = 0, pages = 0;
  while (offset < bytes.length) {
    throwIfAborted(signal);
    if (eos) throw new Error('Chained Ogg streams are unsupported.');
    if (offset + 27 > bytes.length || !signature(bytes.subarray(offset), 'OggS')) throw new Error(`Invalid Ogg page at ${offset}.`);
    const view = new DataView(bytes.buffer, offset);
    if (view.getUint8(4) !== 0) throw new Error('Unsupported Ogg version.');
    const flags = view.getUint8(5);
    const pageSerial = view.getUint32(14, true);
    if (serial === undefined) {
      serial = pageSerial;
      if (!(flags & 2)) throw new Error('Ogg stream is missing BOS.');
    } else if (pageSerial !== serial || flags & 2) throw new Error('Multiplexed/chained Ogg streams are unsupported.');
    if (view.getUint32(18, true) !== sequence++) throw new Error('Ogg sequence gap.');
    if (Boolean(flags & 1) !== Boolean(parts.length)) throw new Error('Invalid Ogg packet continuation.');
    const count = view.getUint8(26), tableOffset = offset + 27;
    if (tableOffset + count > bytes.length) throw new Error('Truncated Ogg lacing table.');
    const table = bytes.subarray(tableOffset, tableOffset + count);
    const payloadOffset = tableOffset + count;
    const end = payloadOffset + table.reduce((sum, value) => sum + value, 0);
    if (end > bytes.length) throw new Error('Truncated Ogg payload.');
    if (oggCrc(bytes.subarray(offset, end)) !== view.getUint32(22, true)) throw new Error(`Ogg CRC mismatch on page ${sequence - 1}.`);
    const granule = view.getBigUint64(6, true);
    if (granule !== 0xffffffffffffffffn) {
      if (granule > BigInt(Number.MAX_SAFE_INTEGER) || Number(granule) < lastGranule) throw new Error('Invalid Ogg granule position.');
      lastGranule = Number(granule);
    }
    let cursor = payloadOffset;
    for (const length of table) {
      parts.push(bytes.subarray(cursor, cursor + length));
      packetSize += length;
      cursor += length;
      if (length < 255) {
        const packet = new Uint8Array(packetSize);
        let at = 0;
        for (const part of parts) { packet.set(part, at); at += part.length; }
        if (packetIndex === 0 && !signature(packet, 'OpusHead')) throw new Error('Missing OpusHead.');
        if (packetIndex === 1 && !signature(packet, 'OpusTags')) throw new Error('Missing OpusTags.');
        if (packetIndex++ >= 2) audioPackets.push(packet);
        parts = []; packetSize = 0;
      }
    }
    eos = Boolean(flags & 4); offset = end;
    if (++pages % 64 === 0) {
      onProgress?.({ phase: 'demux', fraction: offset / bytes.length });
      await yieldTask();
    }
  }
  if (parts.length || !eos || !audioPackets.length) throw new Error('Incomplete Ogg Opus stream.');
  throwIfAborted(signal);
  return { audioPackets, lastGranule };
}
