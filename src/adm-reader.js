/* Copyright (c) 2026 Takayuki Noami / Non-REM Studio. SPDX-License-Identifier: MIT */
// Extracted from the fixed reference parser; no window export or document mutation.
const MAX_CHUNK_READ_BYTES = 32 * 1024 * 1024;
const MAX_OGG_HEADER_READ_BYTES = 96 * 1024 * 1024;
const MAX_SCAN_CHUNKS = 20000;
const ADM_OPUS_PROXY_FORMAT = "adm-opus-proxy-v1";
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

const ADM_CORE_ELEMENTS = [
  "audioProgramme",
  "audioContent",
  "audioObject",
  "audioPackFormat",
  "audioChannelFormat",
  "audioStreamFormat",
  "audioTrackFormat",
  "audioTrackUID",
  "audioBlockFormat",
];

const ADM_STANDARD_TYPE_DEFINITIONS = new Set(["DirectSpeakers", "Matrix", "Objects", "HOA", "Binaural"]);

const BLOCK_STANDARD_CHILDREN = new Set([
  "position",
  "gain",
  "width",
  "height",
  "depth",
  "diffuse",
  "importance",
  "cartesian",
  "channelLock",
  "objectDivergence",
  "jumpPosition",
  "screenRef",
  "zoneExclusion",
  "speakerLabel",
  "headLocked",
  "screenEdgeLock",
  "degree",
  "order",
  "normalization",
  "nfcRefDist",
  "equation",
  "matrix",
  "coefficient",
  "inputChannelFormatIDRef",
  "outputChannelFormatIDRef",
]);

const WAVE_CHANNEL_MASK_BITS = [
  { bit: 0x1, label: "L", role: "Left" },
  { bit: 0x2, label: "R", role: "Right" },
  { bit: 0x4, label: "C", role: "Center" },
  { bit: 0x8, label: "LFE", role: "Sub" },
  { bit: 0x10, label: "Lb", role: "Back L" },
  { bit: 0x20, label: "Rb", role: "Back R" },
  { bit: 0x40, label: "Lcf", role: "Left Center" },
  { bit: 0x80, label: "Rcf", role: "Right Center" },
  { bit: 0x100, label: "Cb", role: "Back Center" },
  { bit: 0x200, label: "Ls", role: "Side L" },
  { bit: 0x400, label: "Rs", role: "Side R" },
  { bit: 0x800, label: "Tc", role: "Top Center" },
  { bit: 0x1000, label: "Ltf", role: "Top Front L" },
  { bit: 0x2000, label: "Tfc", role: "Top Front Center" },
  { bit: 0x4000, label: "Rtf", role: "Top Front R" },
  { bit: 0x8000, label: "Ltr", role: "Top Rear L" },
  { bit: 0x10000, label: "Trc", role: "Top Rear Center" },
  { bit: 0x20000, label: "Rtr", role: "Top Rear R" },
];

export async function inspectAudioFile(file, { signal } = {}) {
  signal?.throwIfAborted();
  if (!file || typeof file.slice !== "function") throw new TypeError("Expected a Blob or File.");
  // Check cancellation around each asynchronous Blob read without global state.
  const original = file;
  file = { name: original.name, size: original.size, slice(start, end) {
    signal?.throwIfAborted();
    return { async arrayBuffer() {
      const buffer = await original.slice(start, end).arrayBuffer(); signal?.throwIfAborted(); return buffer;
    } };
  } };
  const warnings = [];
  const head = new Uint8Array(await readSlice(file, 0, 64));

  if (startsWithAscii(head, "RIFF") || startsWithAscii(head, "RF64") || startsWithAscii(head, "BW64")) {
    return inspectWaveFile(file, warnings);
  }

  if (startsWithAscii(head, "OggS")) {
    return inspectOggOpusFile(file, warnings);
  }

  return {
    kind: "browser-audio",
    fileName: file.name,
    byteLength: file.size,
    isAdmBwf: false,
    format: null,
    warnings,
  };
}

async function inspectWaveFile(file, warnings) {
  const wave = await scanWaveChunks(file, warnings);
  const adm = wave.axmlText ? parseAdmXml(wave.axmlText, warnings) : null;
  const isAdmBwf = Boolean(wave.axmlText || wave.chna);

  if (wave.axmlText && !wave.chna) {
    warnings.push("ADM axml chunk was found without a chna chunk; track UID to PCM track mapping is incomplete.");
  }
  if (adm && wave.chna) {
    adm.monitorChannels = deriveAdmMonitorChannels(adm, wave.chna, warnings);
  }

  return {
    kind: "wave",
    fileName: file.name,
    byteLength: file.size,
    container: wave.container,
    isAdmBwf,
    format: wave.format,
    chunks: wave.chunks,
    chna: wave.chna,
    adm,
    warnings,
  };
}

async function scanWaveChunks(file, warnings) {
  const headerBuffer = await readSlice(file, 0, 12);
  if (headerBuffer.byteLength < 12) {
    throw new Error("File is too small to contain a RIFF/BW64 header.");
  }

  const header = new DataView(headerBuffer);
  const container = readAscii(new Uint8Array(headerBuffer, 0, 4));
  const formType = readAscii(new Uint8Array(headerBuffer, 8, 4));

  if (formType !== "WAVE") {
    throw new Error(`${container} container is not a WAVE/BWF file.`);
  }

  const chunks = {};
  let format = null;
  let chna = null;
  let axmlText = "";
  let ds64 = null;
  let offset = 12;
  let scanned = 0;

  while (offset + 8 <= file.size && scanned < MAX_SCAN_CHUNKS) {
    scanned += 1;
    const chunkHeaderBuffer = await readSlice(file, offset, 8);
    if (chunkHeaderBuffer.byteLength < 8) break;

    const chunkHeader = new DataView(chunkHeaderBuffer);
    const id = readAscii(new Uint8Array(chunkHeaderBuffer, 0, 4));
    const rawSize = chunkHeader.getUint32(4, true);
    const dataOffset = offset + 8;
    let size = rawSize;

    if (rawSize === 0xffffffff) {
      const resolved = resolveRf64ChunkSize(id, ds64);
      if (resolved == null) {
        warnings.push(`Chunk ${id} uses RF64 extended size before ds64 could resolve it; scanning stopped.`);
        break;
      }
      size = resolved;
    }

    chunks[id] = {
      id,
      offset,
      dataOffset,
      size,
      rawSize,
    };

    if (id === "ds64") {
      const body = await readChunkBody(file, dataOffset, size, warnings, id);
      if (body) {
        ds64 = parseDs64(body, warnings);
        chunks[id].ds64 = ds64;
      }
    } else if (id === "fmt ") {
      const body = await readChunkBody(file, dataOffset, size, warnings, id);
      if (body) {
        format = parseFmt(body, warnings);
        chunks[id].format = format;
      }
    } else if (id === "chna") {
      const body = await readChunkBody(file, dataOffset, size, warnings, id);
      if (body) {
        chna = parseChna(body, warnings);
        chunks[id].numUIDs = chna.numUIDs;
        chunks[id].numTracks = chna.numTracks;
      }
    } else if (id === "axml") {
      const body = await readChunkBody(file, dataOffset, size, warnings, id);
      if (body) {
        axmlText = decodeUtf8(body).replace(/\0+$/u, "");
        chunks[id].textBytes = body.byteLength;
      }
    } else if (id === "data") {
      chunks[id].audioData = true;
    }

    const paddedSize = size + (size % 2);
    const nextOffset = dataOffset + paddedSize;
    if (!Number.isSafeInteger(nextOffset) || nextOffset <= offset) {
      warnings.push(`Chunk ${id} size is too large to continue scanning safely.`);
      break;
    }
    offset = nextOffset;
  }

  if (scanned >= MAX_SCAN_CHUNKS) {
    warnings.push("Chunk scan stopped at the safety limit.");
  }

  return {
    container,
    chunks,
    format,
    chna,
    axmlText,
  };
}

function resolveRf64ChunkSize(id, ds64) {
  if (!ds64) return null;
  if (id === "data") return ds64.dataSize;
  if (id === "RIFF" || id === "BW64" || id === "RF64") return ds64.riffSize;
  return ds64.table?.[id] ?? null;
}

async function readChunkBody(file, offset, size, warnings, id) {
  if (size > MAX_CHUNK_READ_BYTES) {
    warnings.push(`Chunk ${id} is ${formatBytes(size)}; metadata preview skipped because it exceeds the read limit.`);
    return null;
  }
  return readSlice(file, offset, size);
}

function parseFmt(buffer, warnings) {
  if (buffer.byteLength < 16) {
    warnings.push("fmt chunk is shorter than the WAVE minimum.");
    return null;
  }

  const view = new DataView(buffer);
  const rawFormatTag = view.getUint16(0, true);
  const channelCount = view.getUint16(2, true);
  const sampleRate = view.getUint32(4, true);
  const byteRate = view.getUint32(8, true);
  const blockAlign = view.getUint16(12, true);
  const bitsPerSample = view.getUint16(14, true);
  let formatTag = rawFormatTag;
  let validBitsPerSample = bitsPerSample;
  let channelMask = 0;
  let subFormatTag = 0;

  if (rawFormatTag === WAVE_FORMAT_EXTENSIBLE && buffer.byteLength >= 40) {
    validBitsPerSample = view.getUint16(18, true) || bitsPerSample;
    channelMask = view.getUint32(20, true);
    subFormatTag = view.getUint16(24, true);
    formatTag = subFormatTag || rawFormatTag;
  }

  const channelMaskChannels = channelMask ? channelMaskToChannels(channelMask) : [];

  return {
    formatTag,
    rawFormatTag,
    formatTagName: formatTagName(formatTag, rawFormatTag),
    channelCount,
    sampleRate,
    byteRate,
    blockAlign,
    bitsPerSample,
    validBitsPerSample,
    channelMask,
    channelMaskHex: channelMask ? `0x${channelMask.toString(16).padStart(8, "0")}` : "",
    channelMaskChannels,
  };
}

function parseDs64(buffer, warnings) {
  if (buffer.byteLength < 28) {
    warnings.push("ds64 chunk is shorter than expected.");
    return null;
  }

  const view = new DataView(buffer);
  const riffSize = readUint64LE(view, 0);
  const dataSize = readUint64LE(view, 8);
  const sampleCount = readUint64LE(view, 16);
  const tableLength = view.getUint32(24, true);
  const table = {};
  let offset = 28;

  for (let index = 0; index < tableLength && offset + 12 <= buffer.byteLength; index += 1) {
    const chunkId = readAscii(new Uint8Array(buffer, offset, 4));
    table[chunkId] = readUint64LE(view, offset + 4);
    offset += 12;
  }

  return { riffSize, dataSize, sampleCount, tableLength, table };
}

function parseChna(buffer, warnings) {
  if (buffer.byteLength < 4) {
    warnings.push("chna chunk is shorter than expected.");
    return { numTracks: 0, numUIDs: 0, entries: [] };
  }

  const view = new DataView(buffer);
  const numTracks = view.getUint16(0, true);
  const numUIDs = view.getUint16(2, true);
  const entries = [];
  let offset = 4;

  for (let index = 0; index < numUIDs && offset + 40 <= buffer.byteLength; index += 1) {
    const trackIndex = view.getUint16(offset, true);
    const audioTrackUID = readFixedString(buffer, offset + 2, 12);
    let audioTrackFormatIDRef = readFixedString(buffer, offset + 14, 14);
    const audioPackFormatIDRef = readFixedString(buffer, offset + 28, 11);

    if (audioTrackFormatIDRef.startsWith("AC_") && audioTrackFormatIDRef.endsWith("_00")) {
      audioTrackFormatIDRef = audioTrackFormatIDRef.slice(0, -3);
    }

    entries.push({
      trackIndex,
      audioTrackUID,
      audioTrackFormatIDRef,
      audioPackFormatIDRef: audioPackFormatIDRef || null,
    });
    offset += 40;
  }

  if (entries.length !== numUIDs) {
    warnings.push(`chna chunk declares ${numUIDs} UID rows but only ${entries.length} rows were readable.`);
  }

  const referencedTracks = new Set(entries.map((entry) => entry.trackIndex).filter(Boolean));
  if (referencedTracks.size !== numTracks) {
    warnings.push(`chna declares ${numTracks} tracks, but ${referencedTracks.size} unique track indexes were read.`);
  }

  return {
    numTracks,
    numUIDs,
    entries,
  };
}

async function inspectOggOpusFile(file, warnings) {
  const packets = await readOggPackets(file, 2, Math.min(file.size, MAX_OGG_HEADER_READ_BYTES), warnings);
  const headPacket = packets[0]?.data || null;

  if (!headPacket || !startsWithAscii(headPacket, "OpusHead")) {
    warnings.push("Ogg container was found, but OpusHead was not readable; browser decode path will be used.");
    return {
      kind: "ogg",
      fileName: file.name,
      byteLength: file.size,
      isAdmBwf: false,
      format: null,
      warnings,
    };
  }

  const head = parseOpusHeadPacket(headPacket, warnings);
  const tags = packets[1]?.data && startsWithAscii(packets[1].data, "OpusTags")
    ? parseOpusTagsPacket(packets[1].data, warnings)
    : null;
  const admProxy = tags ? await readAdmOpusProxy(tags, warnings) : null;
  const adm = admProxy?.adm || null;
  const chna = admProxy?.chna || null;
  const isAdmBwf = Boolean(admProxy?.format === ADM_OPUS_PROXY_FORMAT && (adm || chna));

  if (adm && chna) {
    adm.monitorChannels = deriveAdmMonitorChannels(adm, chna, warnings);
  }

  return {
    kind: "ogg-opus",
    fileName: file.name,
    byteLength: file.size,
    isAdmBwf,
    format: {
      formatTagName: admProxy ? "Opus ADM proxy" : "Opus",
      channelCount: head.channelCount,
      sampleRate: 48000,
      inputSampleRate: head.inputSampleRate,
      bitsPerSample: 0,
      version: head.version,
      preSkip: head.preSkip,
      outputGain: head.outputGain,
      mappingFamily: head.mappingFamily,
      streamCount: head.streamCount,
      coupledStreamCount: head.coupledStreamCount,
      channelMapping: head.channelMapping,
      sourceBitsPerSample: admProxy?.manifest?.audio?.source_bits_per_sample || 0,
    },
    chna,
    adm,
    admProxy,
    opusTags: tags
      ? {
          vendor: tags.vendor,
          commentNames: tags.commentNames,
        }
      : null,
    warnings,
  };
}

async function readOggPackets(file, maxPackets, maxBytes, warnings) {
  const bytes = new Uint8Array(await readSlice(file, 0, maxBytes));
  const packets = [];
  let offset = 0;
  let packetParts = [];
  let packetSize = 0;

  while (offset + 27 <= bytes.byteLength && packets.length < maxPackets) {
    if (!startsWithAscii(bytes.subarray(offset, offset + 4), "OggS")) {
      warnings.push(`Ogg page capture pattern was not found at byte ${offset}; header scan stopped.`);
      break;
    }

    const pageSegments = bytes[offset + 26];
    const segmentTableOffset = offset + 27;
    const payloadOffset = segmentTableOffset + pageSegments;
    if (payloadOffset > bytes.byteLength) {
      warnings.push("Ogg page segment table is truncated; header scan stopped.");
      break;
    }

    let payloadSize = 0;
    for (let index = 0; index < pageSegments; index += 1) {
      payloadSize += bytes[segmentTableOffset + index];
    }
    if (payloadOffset + payloadSize > bytes.byteLength) {
      warnings.push("Ogg header packet is larger than the local read limit; embedded metadata was not fully read.");
      break;
    }

    let payloadCursor = payloadOffset;
    for (let index = 0; index < pageSegments && packets.length < maxPackets; index += 1) {
      const segmentSize = bytes[segmentTableOffset + index];
      const segment = bytes.slice(payloadCursor, payloadCursor + segmentSize);
      payloadCursor += segmentSize;
      packetParts.push(segment);
      packetSize += segmentSize;
      if (segmentSize < 255) {
        packets.push({ data: concatBytes(packetParts, packetSize) });
        packetParts = [];
        packetSize = 0;
      }
    }

    offset = payloadOffset + payloadSize;
  }

  if (packets.length < maxPackets && maxBytes < file.size) {
    warnings.push("Ogg header scan reached the read limit before all requested packets were available.");
  }
  return packets;
}

function parseOpusHeadPacket(packet, warnings) {
  if (packet.byteLength < 19) {
    throw new Error("OpusHead packet is shorter than the required 19 bytes.");
  }
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const version = view.getUint8(8);
  const channelCount = view.getUint8(9);
  const preSkip = view.getUint16(10, true);
  const inputSampleRate = view.getUint32(12, true);
  const outputGain = view.getInt16(16, true);
  const mappingFamily = view.getUint8(18);
  let streamCount = channelCount <= 2 ? 1 : 0;
  let coupledStreamCount = channelCount === 2 ? 1 : 0;
  let channelMapping = channelCount === 2 ? [0, 1] : channelCount === 1 ? [0] : [];

  if (mappingFamily !== 0) {
    if (packet.byteLength < 21 + channelCount) {
      warnings.push("OpusHead channel mapping table is truncated.");
    } else {
      streamCount = view.getUint8(19);
      coupledStreamCount = view.getUint8(20);
      channelMapping = Array.from(packet.slice(21, 21 + channelCount));
    }
  }

  return {
    version,
    channelCount,
    preSkip,
    inputSampleRate,
    outputGain,
    mappingFamily,
    streamCount,
    coupledStreamCount,
    channelMapping,
  };
}

function parseOpusTagsPacket(packet, warnings) {
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  let offset = 8;
  if (packet.byteLength < offset + 4) {
    warnings.push("OpusTags packet is truncated before the vendor string.");
    return null;
  }

  const vendorLength = view.getUint32(offset, true);
  offset += 4;
  if (offset + vendorLength + 4 > packet.byteLength) {
    warnings.push("OpusTags vendor string is truncated.");
    return null;
  }
  const vendor = decodeUtf8(packet.slice(offset, offset + vendorLength));
  offset += vendorLength;
  const commentCount = view.getUint32(offset, true);
  offset += 4;
  const comments = {};
  const commentNames = [];

  for (let index = 0; index < commentCount && offset + 4 <= packet.byteLength; index += 1) {
    const commentLength = view.getUint32(offset, true);
    offset += 4;
    if (offset + commentLength > packet.byteLength) {
      warnings.push("OpusTags comment list is truncated.");
      break;
    }
    const comment = decodeUtf8(packet.slice(offset, offset + commentLength));
    offset += commentLength;
    const separator = comment.indexOf("=");
    if (separator <= 0) continue;
    const name = comment.slice(0, separator).toUpperCase();
    const value = comment.slice(separator + 1);
    comments[name] = value;
    commentNames.push(name);
  }

  return { vendor, comments, commentNames };
}

async function readAdmOpusProxy(tags, warnings) {
  const proxyFormat = tags.comments.ADM_PROXY_FORMAT || "";
  if (proxyFormat !== ADM_OPUS_PROXY_FORMAT) return null;

  try {
    const manifest = await decodeGzipBase64Json(tags.comments.ADM_EMBED_MANIFEST_JSON_GZIP_BASE64, "ADM proxy manifest");
    const chunksDocument = await decodeGzipBase64Json(tags.comments.ADM_CHUNKS_JSON_GZIP_BASE64, "ADM proxy chunks");
    const chunkByFourcc = new Map((chunksDocument?.chunks || []).map((chunk) => [chunk.fourcc, chunk]));
    const fmtPayload = decodeEmbeddedChunkPayload(chunkByFourcc.get("fmt "), warnings, "fmt ");
    const chnaPayload = decodeEmbeddedChunkPayload(chunkByFourcc.get("chna"), warnings, "chna");
    const axmlPayload = decodeEmbeddedChunkPayload(chunkByFourcc.get("axml"), warnings, "axml");
    const format = fmtPayload ? parseFmt(fmtPayload.buffer.slice(fmtPayload.byteOffset, fmtPayload.byteOffset + fmtPayload.byteLength), warnings) : null;
    const chna = chnaPayload ? parseChna(chnaPayload.buffer.slice(chnaPayload.byteOffset, chnaPayload.byteOffset + chnaPayload.byteLength), warnings) : null;
    const axmlText = axmlPayload ? decodeUtf8(axmlPayload).replace(/\0+$/u, "") : "";
    const adm = axmlText ? parseAdmXml(axmlText, warnings) : null;

    if (!format) warnings.push("ADM Opus proxy did not contain a readable embedded fmt chunk.");
    if (!adm) warnings.push("ADM Opus proxy did not contain readable embedded ADM axml.");
    if (!chna) warnings.push("ADM Opus proxy did not contain readable embedded chna.");

    return {
      format: manifest?.format || proxyFormat,
      profile: manifest?.profile || tags.comments.ADM_PROXY_PROFILE || "",
      sourceSha256: manifest?.source?.sha256 || tags.comments.SOURCE_SHA256 || "",
      manifest,
      sourceFormat: format,
      chna,
      adm,
    };
  } catch (error) {
    warnings.push(`ADM Opus proxy metadata could not be restored: ${error.message}`);
    return {
      format: proxyFormat,
      profile: tags.comments.ADM_PROXY_PROFILE || "",
      sourceSha256: tags.comments.SOURCE_SHA256 || "",
    };
  }
}

async function decodeGzipBase64Json(value, label) {
  if (!value) {
    throw new Error(`${label} tag is missing`);
  }
  if (typeof DecompressionStream === "undefined") {
    throw new Error("gzip metadata requires DecompressionStream support in this browser");
  }
  const compressed = base64ToBytes(value);
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const chunks = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > MAX_CHUNK_READ_BYTES) throw new Error(`${label} metadata exceeds 32 MiB.`);
      chunks.push(value);
    }
  } finally { await reader.cancel(); reader.releaseLock(); }
  const text = new TextDecoder().decode(concatBytes(chunks, size));
  return JSON.parse(text);
}

function decodeEmbeddedChunkPayload(chunk, warnings, label) {
  if (!chunk?.payload_base64) return null;
  if (chunk.payload_encoding && chunk.payload_encoding !== "base64") {
    warnings.push(`Embedded ${label} chunk uses unsupported ${chunk.payload_encoding} encoding.`);
    return null;
  }
  return base64ToBytes(chunk.payload_base64);
}

function base64ToBytes(value) {
  const clean = String(value || "").replace(/\s+/gu, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let offset = 0; offset < binary.length; offset += 8192) {
    const slice = binary.slice(offset, offset + 8192);
    for (let index = 0; index < slice.length; index += 1) {
      bytes[offset + index] = slice.charCodeAt(index);
    }
  }
  return bytes;
}

function concatBytes(parts, size) {
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}

export function parseAdmXml(axmlText, warnings = []) {
  if (typeof DOMParser === "undefined") {
    warnings.push("DOMParser is not available; ADM XML was not parsed.");
    return null;
  }

  const doc = new DOMParser().parseFromString(axmlText, "application/xml");
  const parserErrors = elementsByLocalName(doc, "parsererror");
  if (parserErrors.length) {
    warnings.push("ADM axml could not be parsed as XML.");
    return null;
  }

  const counts = {};
  for (const name of ADM_CORE_ELEMENTS) {
    counts[name] = elementsByLocalName(doc, name).length;
  }

  const typeDefinitions = countTypeDefinitions(doc);
  const unsupportedTypeDefinitions = Object.keys(typeDefinitions).filter(
    (typeDefinition) => typeDefinition && !ADM_STANDARD_TYPE_DEFINITIONS.has(typeDefinition),
  );
  if (unsupportedTypeDefinitions.length) {
    warnings.push(`Unsupported ADM typeDefinition ignored: ${unsupportedTypeDefinitions.join(", ")}.`);
  }

  const ignoredBinauralModes = findIgnoredBinauralModes(doc);
  if (ignoredBinauralModes.length) {
    warnings.push("Non-standard binaural render mode metadata was ignored; only ADM standard parameters are read.");
  }

  const unsupportedBlockChildren = countUnsupportedBlockChildren(doc);
  const programmes = elementsByLocalName(doc, "audioProgramme").slice(0, 24).map((element) =>
    readNamedAdmElement(element, "audioProgrammeID", "audioProgrammeName"),
  );
  const contents = elementsByLocalName(doc, "audioContent").slice(0, 32).map((element) =>
    readNamedAdmElement(element, "audioContentID", "audioContentName"),
  );
  const objects = elementsByLocalName(doc, "audioObject").slice(0, 64).map(readAudioObject);
  const packs = elementsByLocalName(doc, "audioPackFormat").slice(0, 128).map(readAudioPackFormat);
  const channels = elementsByLocalName(doc, "audioChannelFormat").slice(0, 128).map(readAudioChannelFormat);
  const streamFormats = elementsByLocalName(doc, "audioStreamFormat").slice(0, 256).map(readAudioStreamFormat);
  const trackFormats = elementsByLocalName(doc, "audioTrackFormat").slice(0, 256).map(readAudioTrackFormat);
  const trackUids = elementsByLocalName(doc, "audioTrackUID").slice(0, 256).map(readTrackUid);
  const blocks = elementsByLocalName(doc, "audioBlockFormat").slice(0, 256).map(readAudioBlockFormat);

  return {
    standardOnly: true,
    counts,
    typeDefinitions,
    unsupportedTypeDefinitions,
    ignoredBinauralModes,
    unsupportedBlockChildren,
    programmes,
    contents,
    objects,
    packs,
    channels,
    streamFormats,
    trackFormats,
    trackUids,
    blocks,
  };
}

function readNamedAdmElement(element, idAttribute, nameAttribute, includeTypeDefinition = false) {
  const item = {
    id: element.getAttribute(idAttribute) || element.getAttribute("UID") || "",
    name: element.getAttribute(nameAttribute) || "",
  };
  if (includeTypeDefinition) {
    item.typeDefinition = element.getAttribute("typeDefinition") || "";
    item.typeLabel = element.getAttribute("typeLabel") || "";
  }
  return item;
}

function readAudioObject(element) {
  const gain = readAdmGain(childElement(element, "gain"));
  return {
    ...readNamedAdmElement(element, "audioObjectID", "audioObjectName"),
    start: element.getAttribute("start") || "",
    duration: element.getAttribute("duration") || "",
    gain: gain.linear,
    gainValue: gain.value,
    gainUnit: gain.unit,
    audioPackFormatIDRefs: childTexts(element, "audioPackFormatIDRef"),
    audioTrackUIDRefs: childTexts(element, "audioTrackUIDRef"),
  };
}

function readAudioPackFormat(element) {
  return {
    ...readNamedAdmElement(element, "audioPackFormatID", "audioPackFormatName", true),
    audioChannelFormatIDRefs: childTexts(element, "audioChannelFormatIDRef"),
    audioPackFormatIDRefs: childTexts(element, "audioPackFormatIDRef"),
  };
}

function readAudioChannelFormat(element) {
  return {
    ...readNamedAdmElement(element, "audioChannelFormatID", "audioChannelFormatName", true),
    blocks: Array.from(element.children)
      .filter((child) => child.localName === "audioBlockFormat")
      .map(readAudioBlockFormat),
  };
}

function readTrackUid(element) {
  return {
    id: element.getAttribute("UID") || "",
    sampleRate: element.getAttribute("sampleRate") || "",
    bitDepth: element.getAttribute("bitDepth") || "",
    audioTrackFormatIDRef: childText(element, "audioTrackFormatIDRef"),
    audioPackFormatIDRef: childText(element, "audioPackFormatIDRef"),
    audioChannelFormatIDRef: childText(element, "audioChannelFormatIDRef"),
  };
}

function readAudioStreamFormat(element) {
  return {
    ...readNamedAdmElement(element, "audioStreamFormatID", "audioStreamFormatName", true),
    audioChannelFormatIDRef: childText(element, "audioChannelFormatIDRef"),
    audioPackFormatIDRef: childText(element, "audioPackFormatIDRef"),
    audioTrackFormatIDRef: childText(element, "audioTrackFormatIDRef"),
  };
}

function readAudioTrackFormat(element) {
  return {
    ...readNamedAdmElement(element, "audioTrackFormatID", "audioTrackFormatName", true),
    audioStreamFormatIDRef: childText(element, "audioStreamFormatIDRef"),
  };
}

function readAudioBlockFormat(element) {
  const block = {
    id: element.getAttribute("audioBlockFormatID") || "",
    rtime: element.getAttribute("rtime") || "",
    duration: element.getAttribute("duration") || "",
    lstart: element.getAttribute("lstart") || "",
    lduration: element.getAttribute("lduration") || "",
    position: {},
    standard: {},
  };

  for (const child of element.children) {
    const name = child.localName;
    if (!BLOCK_STANDARD_CHILDREN.has(name)) continue;

    if (name === "position") {
      const coordinate = child.getAttribute("coordinate") || child.getAttribute("screenEdgeLock") || "value";
      block.position[coordinate] = numberText(child.textContent);
      continue;
    }

    if (name === "gain") {
      block.standard.gain = readAdmGain(child);
      continue;
    }

    if (name === "objectDivergence") {
      block.standard.objectDivergence = {
        value: numberText(child.textContent),
        azimuthRange: numberText(childText(child, "azimuthRange")),
        positionRange: numberText(childText(child, "positionRange")),
      };
      continue;
    }

    if (name === "channelLock") {
      block.standard.channelLock = {
        value: booleanText(child.textContent),
        maxDistance: numberText(child.getAttribute("maxDistance")),
      };
      continue;
    }

    if (name === "jumpPosition") {
      block.standard.jumpPosition = {
        value: booleanText(child.textContent),
        interpolationLength: child.getAttribute("interpolationLength") || "",
      };
      continue;
    }

    if (name === "zoneExclusion") {
      block.standard.zoneExclusion = Array.from(child.children).map((zone) => ({
        minX: numberText(zone.getAttribute("minX")),
        maxX: numberText(zone.getAttribute("maxX")),
        minY: numberText(zone.getAttribute("minY")),
        maxY: numberText(zone.getAttribute("maxY")),
        minZ: numberText(zone.getAttribute("minZ")),
        maxZ: numberText(zone.getAttribute("maxZ")),
      }));
      continue;
    }

    if (name === "speakerLabel") {
      block.standard.speakerLabel = child.textContent.trim();
      continue;
    }

    block.standard[name] = valueText(child.textContent);
  }

  return block;
}

function deriveAdmMonitorChannels(adm, chna, warnings) {
  const channelById = mapById(adm.channels);
  const packById = mapById(adm.packs);
  const trackUidById = mapById(adm.trackUids);
  const streamFormatById = mapById(adm.streamFormats);
  const trackFormatById = mapById(adm.trackFormats);
  const objectByTrackUid = new Map();

  for (const object of adm.objects) {
    for (const trackUidRef of object.audioTrackUIDRefs || []) {
      objectByTrackUid.set(normalizeId(trackUidRef), object);
    }
  }

  const monitorChannels = [];
  const sortedEntries = [...(chna.entries || [])].sort((a, b) => a.trackIndex - b.trackIndex);

  for (const entry of sortedEntries) {
    const trackUid = trackUidById.get(normalizeId(entry.audioTrackUID)) || null;
    const packId = entry.audioPackFormatIDRef || trackUid?.audioPackFormatIDRef || "";
    const pack = packById.get(normalizeId(packId)) || null;
    const object = objectByTrackUid.get(normalizeId(entry.audioTrackUID)) || findObjectForPack(adm.objects, packId);
    const trackFormatId = entry.audioTrackFormatIDRef?.startsWith("AT_")
      ? entry.audioTrackFormatIDRef
      : trackUid?.audioTrackFormatIDRef || "";
    const trackFormat = trackFormatById.get(normalizeId(trackFormatId)) || null;
    const streamFormat = streamFormatById.get(normalizeId(trackFormat?.audioStreamFormatIDRef)) || null;
    const channelRef =
      entry.audioTrackFormatIDRef?.startsWith("AC_")
        ? entry.audioTrackFormatIDRef
        : trackUid?.audioChannelFormatIDRef || streamFormat?.audioChannelFormatIDRef || singleChannelRefForPack(pack);
    const channel = channelById.get(normalizeId(channelRef)) || null;
    const firstBlock = channel?.blocks?.[0] || null;
    const objectGain = Number.isFinite(object?.gain) ? object.gain : 1;
    const blockTimeline = buildAdmBlockTimeline(channel?.blocks || [], objectGain);
    const initialFrame = blockTimeline[0] || null;
    const position = initialFrame?.position || admBlockPositionToSpherical(firstBlock);

    if (!position) {
      if (channelRef || packId || entry.audioTrackUID) {
        warnings.push(`ADM track ${entry.trackIndex} has no readable standard position; generic monitor placement is used.`);
      }
      const genericChannel = genericAdmMonitorChannel(entry, object, channel, monitorChannels.length);
      genericChannel.gain = initialFrame?.gain ?? objectGain;
      genericChannel.extent = initialFrame?.extent || emptyAdmExtent();
      genericChannel.admTimeline = blockTimeline;
      monitorChannels.push(genericChannel);
      continue;
    }

    const speakerLabel = firstBlock?.standard?.speakerLabel || "";
    const objectName = object?.name || channel?.name || entry.audioTrackUID;
    const blockGain = Number.isFinite(firstBlock?.standard?.gain?.linear) ? firstBlock.standard.gain.linear : 1;
    monitorChannels.push({
      label: compactLabel(objectName, entry.trackIndex),
      role: `${channel?.typeDefinition || "ADM"} track ${entry.trackIndex}`,
      azimuth: position.azimuth,
      elevation: position.elevation,
      distance: position.distance,
      gain: initialFrame?.gain ?? objectGain * blockGain,
      extent: initialFrame?.extent || admBlockExtent(firstBlock) || emptyAdmExtent(),
      lfe: /(^|[^a-z])lfe([^a-z]|$)/iu.test(`${objectName} ${channel?.name || ""} ${speakerLabel}`),
      sourceChannelIndex: Math.max(0, entry.trackIndex - 1),
      admTimeline: blockTimeline,
      admObject: {
        objectId: object?.id || "",
        objectName,
        audioTrackUID: entry.audioTrackUID,
        audioChannelFormatID: channel?.id || "",
        typeDefinition: channel?.typeDefinition || "",
        rtime: firstBlock?.rtime || "",
        duration: firstBlock?.duration || "",
      },
    });
  }

  return monitorChannels;
}

function buildAdmBlockTimeline(blocks, objectGain) {
  const rawFrames = [];
  let fallbackStart = 0;

  for (const block of blocks || []) {
    const explicitStart = admTimeToSeconds(block.rtime) ?? admTimeToSeconds(block.lstart);
    const start = Number.isFinite(explicitStart) ? explicitStart : fallbackStart;
    const duration = admTimeToSeconds(block.duration) ?? admTimeToSeconds(block.lduration);
    const end = Number.isFinite(duration) ? start + Math.max(0, duration) : null;
    const blockGain = Number.isFinite(block?.standard?.gain?.linear) ? block.standard.gain.linear : 1;

    rawFrames.push({
      start: Math.max(0, start),
      end,
      duration: Number.isFinite(duration) ? Math.max(0, duration) : null,
      position: admBlockPositionToSpherical(block),
      gain: objectGain * blockGain,
      extent: admBlockExtent(block),
      jumpPosition: block?.standard?.jumpPosition?.value === true,
      interpolationLength: admTimeToSeconds(block?.standard?.jumpPosition?.interpolationLength),
    });

    fallbackStart = Number.isFinite(end) ? end : Math.max(fallbackStart, start);
  }

  rawFrames.sort((a, b) => a.start - b.start);

  let lastPosition = null;
  let lastGain = Number.isFinite(objectGain) ? objectGain : 1;
  let lastExtent = emptyAdmExtent();

  return rawFrames.map((frame, index) => {
    const next = rawFrames[index + 1] || null;
    const end = Number.isFinite(frame.end) && frame.end > frame.start
      ? frame.end
      : Number.isFinite(next?.start) && next.start > frame.start
        ? next.start
        : null;
    const position = frame.position || lastPosition;
    const gain = Number.isFinite(frame.gain) ? frame.gain : lastGain;
    const extent = frame.extent || lastExtent;

    if (position) lastPosition = position;
    lastGain = gain;
    lastExtent = extent;

    return {
      start: frame.start,
      end,
      duration: end == null ? null : Math.max(0, end - frame.start),
      position,
      gain,
      extent,
      jumpPosition: frame.jumpPosition,
      interpolationLength: frame.interpolationLength,
    };
  });
}

function genericAdmMonitorChannel(entry, object, channel, index) {
  const name = object?.name || channel?.name || entry.audioTrackUID || `Track ${entry.trackIndex}`;
  return {
    label: compactLabel(name, entry.trackIndex),
    role: `ADM track ${entry.trackIndex}`,
    azimuth: distributeFallbackAzimuth(index, 12),
    elevation: 0,
    distance: 1.2,
    sourceChannelIndex: Math.max(0, entry.trackIndex - 1),
    admObject: {
      objectId: object?.id || "",
      objectName: name,
      audioTrackUID: entry.audioTrackUID,
      audioChannelFormatID: channel?.id || "",
      typeDefinition: channel?.typeDefinition || "",
    },
  };
}

function admBlockPositionToSpherical(block) {
  if (!block?.position) return null;

  const azimuth = positionNumber(block.position, ["azimuth", "az"]);
  const elevation = positionNumber(block.position, ["elevation", "el"]);
  const distance = positionNumber(block.position, ["distance", "dist"]);

  if (azimuth != null || elevation != null || distance != null) {
    return {
      azimuth: normalizeDegrees(azimuth ?? 0),
      elevation: clampNumber(elevation ?? 0, -90, 90),
      distance: normalizeAdmDistance(distance),
    };
  }

  const x = positionNumber(block.position, ["X", "x"]);
  const y = positionNumber(block.position, ["Y", "y"]);
  const z = positionNumber(block.position, ["Z", "z"]);
  if (x == null && y == null && z == null) return null;

  const cartX = x ?? 0;
  const cartY = y ?? 1;
  const cartZ = z ?? 0;
  const horizontal = Math.hypot(cartX, cartY) || 1;
  return {
    azimuth: normalizeDegrees((Math.atan2(cartX, cartY) * 180) / Math.PI),
    elevation: clampNumber((Math.atan2(cartZ, horizontal) * 180) / Math.PI, -90, 90),
    distance: normalizeAdmDistance(Math.hypot(cartX, cartY, cartZ)),
  };
}

function admBlockExtent(block) {
  const standard = block?.standard;
  if (!standard) return null;

  const width = finiteExtentValue(standard.width);
  const height = finiteExtentValue(standard.height);
  const depth = finiteExtentValue(standard.depth);
  if (width == null && height == null && depth == null) return null;

  return {
    width: width ?? 0,
    height: height ?? 0,
    depth: depth ?? 0,
  };
}

function emptyAdmExtent() {
  return { width: 0, height: 0, depth: 0 };
}

function finiteExtentValue(value) {
  if (!Number.isFinite(value)) return null;
  return clampNumber(value, 0, 360);
}

function findObjectForPack(objects, packId) {
  const normalizedPackId = normalizeId(packId);
  if (!normalizedPackId) return null;
  return objects.find((object) =>
    (object.audioPackFormatIDRefs || []).some((ref) => normalizeId(ref) === normalizedPackId),
  ) || null;
}

function singleChannelRefForPack(pack) {
  const refs = pack?.audioChannelFormatIDRefs || [];
  return refs.length === 1 ? refs[0] : "";
}

function mapById(items) {
  return new Map((items || []).filter((item) => item.id).map((item) => [normalizeId(item.id), item]));
}

function normalizeId(value) {
  return String(value || "").trim().toUpperCase();
}

function compactLabel(name, trackIndex) {
  const cleaned = String(name || "").trim();
  if (!cleaned) return `T${trackIndex}`;
  if (/^ATU_/iu.test(cleaned)) return `T${trackIndex}`;
  return cleaned.length > 12 ? `${cleaned.slice(0, 11)}...` : cleaned;
}

function positionNumber(position, names) {
  for (const name of names) {
    const value = position[name];
    if (Number.isFinite(value)) return value;
  }
  return null;
}

function normalizeDegrees(value) {
  let normalized = Number(value) || 0;
  while (normalized > 180) normalized -= 360;
  while (normalized < -180) normalized += 360;
  return normalized;
}

function normalizeAdmDistance(value) {
  const distance = Number.isFinite(value) ? value : 1;
  return clampNumber(distance, 0.25, 5);
}

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

function distributeFallbackAzimuth(index, count) {
  return Math.round((index / Math.max(1, count)) * 360 - 180);
}

function countTypeDefinitions(doc) {
  const counts = {};
  for (const element of [...elementsByLocalName(doc, "audioPackFormat"), ...elementsByLocalName(doc, "audioChannelFormat")]) {
    const typeDefinition = element.getAttribute("typeDefinition") || "";
    if (!typeDefinition) continue;
    counts[typeDefinition] = (counts[typeDefinition] || 0) + 1;
  }
  return counts;
}

function findIgnoredBinauralModes(doc) {
  const ignored = [];
  for (const element of Array.from(doc.getElementsByTagName("*"))) {
    for (const attribute of Array.from(element.attributes || [])) {
      const name = attribute.localName.toLowerCase();
      const value = attribute.value.trim();
      if (
        name === "rendermode" ||
        name === "binauralmode" ||
        name === "binauralrendermode" ||
        (/binaural/u.test(name) && /^(near|mid|far)$/iu.test(value))
      ) {
        ignored.push({
          element: element.localName,
          attribute: attribute.localName,
          value,
        });
      }
    }
  }
  return ignored;
}

function countUnsupportedBlockChildren(doc) {
  const counts = {};
  for (const block of elementsByLocalName(doc, "audioBlockFormat")) {
    for (const child of Array.from(block.children)) {
      if (BLOCK_STANDARD_CHILDREN.has(child.localName)) continue;
      counts[child.localName] = (counts[child.localName] || 0) + 1;
    }
  }
  return counts;
}

function elementsByLocalName(root, localName) {
  return Array.from(root.getElementsByTagName("*")).filter((element) => element.localName === localName);
}

function childTexts(element, localName) {
  return Array.from(element.children)
    .filter((child) => child.localName === localName)
    .map((child) => child.textContent.trim())
    .filter(Boolean);
}

function childElement(element, localName) {
  return Array.from(element.children).find((child) => child.localName === localName) || null;
}

function childText(element, localName) {
  return childTexts(element, localName)[0] || "";
}

function readAdmGain(element) {
  const value = numberText(element?.textContent);
  const unit = String(element?.getAttribute("gainUnit") || element?.getAttribute("unit") || "").trim();
  return {
    value,
    unit,
    linear: admGainToLinear(value, unit),
  };
}

function admGainToLinear(value, unit) {
  if (!Number.isFinite(value)) return null;
  const normalizedUnit = String(unit || "").trim().toLowerCase();
  if (normalizedUnit === "db") return Math.pow(10, value / 20);
  if (normalizedUnit === "linear") return value;
  return value === 0 ? 1 : value;
}

function valueText(text) {
  const trimmed = String(text || "").trim();
  const numeric = Number(trimmed);
  if (trimmed !== "" && Number.isFinite(numeric)) return numeric;
  const booleanValue = booleanText(trimmed);
  return booleanValue == null ? trimmed : booleanValue;
}

function admTimeToSeconds(value) {
  const text = String(value || "").trim();
  if (!text) return null;

  const normalized = text.replace(/^T/u, "").replace(/s$/iu, "");
  if (/^\d+(?:\.\d+)?$/u.test(normalized)) {
    const seconds = Number(normalized);
    return Number.isFinite(seconds) ? seconds : null;
  }

  const parts = normalized.split(":");
  if (parts.length < 2 || parts.length > 3) return null;

  const numbers = parts.map((part) => Number(part));
  if (numbers.some((number) => !Number.isFinite(number))) return null;
  if (numbers.some((number, index) => index < numbers.length - 1 && number < 0)) return null;

  if (numbers.length === 2) {
    return numbers[0] * 60 + numbers[1];
  }
  return numbers[0] * 3600 + numbers[1] * 60 + numbers[2];
}

function numberText(text) {
  const value = Number(String(text || "").trim());
  return Number.isFinite(value) ? value : null;
}

function booleanText(text) {
  const normalized = String(text || "").trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return null;
}

function channelMaskToChannels(mask) {
  return WAVE_CHANNEL_MASK_BITS.filter((entry) => (mask & entry.bit) !== 0).map(({ bit, label, role }) => ({
    bit,
    label,
    role,
  }));
}

function formatTagName(formatTag, rawFormatTag) {
  if (rawFormatTag === WAVE_FORMAT_EXTENSIBLE) {
    if (formatTag === 1) return "PCM extensible";
    if (formatTag === 3) return "IEEE float extensible";
    return `extensible 0x${formatTag.toString(16)}`;
  }
  if (formatTag === 1) return "PCM";
  if (formatTag === 3) return "IEEE float";
  if (formatTag === 0x0006) return "A-law";
  if (formatTag === 0x0007) return "mu-law";
  return `0x${formatTag.toString(16)}`;
}

async function readSlice(file, offset, length) {
  const end = Math.min(file.size, offset + length);
  return file.slice(offset, end).arrayBuffer();
}

function readUint64LE(view, offset) {
  const low = view.getUint32(offset, true);
  const high = view.getUint32(offset + 4, true);
  return high * 0x100000000 + low;
}

function readFixedString(buffer, offset, length) {
  const bytes = new Uint8Array(buffer, offset, length);
  if (bytes.every((value) => value === 0)) return "";
  return readAscii(bytes).replace(/\0+$/u, "").trimEnd();
}

function readAscii(bytes) {
  return String.fromCharCode(...bytes);
}

function decodeUtf8(buffer) {
  return new TextDecoder("utf-8").decode(buffer);
}

function startsWithAscii(bytes, text) {
  if (bytes.length < text.length) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

function indexOfAscii(bytes, text) {
  const needle = Array.from(text).map((char) => char.charCodeAt(0));
  for (let index = 0; index <= bytes.length - needle.length; index += 1) {
    let matched = true;
    for (let subIndex = 0; subIndex < needle.length; subIndex += 1) {
      if (bytes[index + subIndex] !== needle[subIndex]) {
        matched = false;
        break;
      }
    }
    if (matched) return index;
  }
  return -1;
}

function formatBytes(value) {
  if (!Number.isFinite(value)) return "unknown size";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MiB`;
}
