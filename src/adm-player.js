/* Copyright (c) 2026 Takayuki Noami / Non-REM Studio. SPDX-License-Identifier: MIT */
import { inspectAudioFile, parseAdmXml } from './adm-reader.js';
import { decodeAudio, playbackSupport } from './adm-audio-decoder.js';
import { admTimelineStateAt } from './adm-timeline.js';
import { clampNumber, normalizeExtent, normalizeSignedDegrees } from './math.js';
import { layouts, detectedSpeakerPositions } from './layouts.js';
import { createRoute, routeValues, disconnectRoute, channelOutputMode } from './spatial.js';

export class ADMPlayer extends EventTarget {
  static version = '0.1.0-dev';
  static layouts = layouts;
  static parseAdmXml = parseAdmXml;
  static async inspect(file, options = {}) {
    const info = await inspectAudioFile(file, options);
    options.signal?.throwIfAborted();
    info.playbackSupport = playbackSupport(info);
    return info;
  }
  static async decode(file, options = {}) {
    const metadata = options.metadata ?? await this.inspect(file, options);
    return { metadata, ...await decodeAudio(file, metadata, options) };
  }

  constructor(options = {}) {
    super();
    this.options = options;
    this.audioContext = options.audioContext ?? options.destination?.context ?? null;
    this._ownsContext = !this.audioContext;
    this._destination = options.destination ?? null;
    if (this._destination && this.audioContext && this._destination.context !== this.audioContext) throw new Error('Destination belongs to another AudioContext.');
    this._volume = options.volume ?? 0.85;
    this._orientation = { yaw: 0, pitch: 0 };
    this._space = '3d';
    this._state = 'empty'; this._offset = 0;
    this._generation = 0; this._transport = 0; this._controller = null;
    this._sources = []; this._routes = []; this._buffers = [];
    this._channels = []; this._metadata = null; this._duration = 0;
    this._master = null; this._analyser = null;
    this.setVolume(this._volume);
  }
  get state() { return this._state; }
  get metadata() { return this._metadata; }
  get duration() { return this._duration; }
  get currentTime() {
    return this._state === 'playing' ? clampNumber(this._offset + Math.max(0, this.audioContext.currentTime - this._startedAt), 0, this.duration) : this._offset;
  }
  get volume() { return this._volume; }
  get orientation() { return { ...this._orientation }; }
  get spaceMode() { return this._space; }
  get channels() { return this.getSceneAt(this.currentTime); }
  get diagnostics() {
    return { state: this.state, contextState: this.audioContext?.state ?? 'none', mode: this._mode ?? null,
      duration: this.duration, currentTime: this.currentTime, tracks: this._channels.length,
      decodedPeak: this._peak ?? 0, paddedFrames: this._paddedFrames ?? 0,
      ownsAudioContext: this._ownsContext, volume: this.volume, orientation: this.orientation, spaceMode: this.spaceMode };
  }
  _assertAlive() { if (this.state === 'disposed') throw new Error('ADMPlayer has been disposed.'); }
  _emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
    const callback = this.options[{ progress: 'onProgress', warning: 'onWarning', statechange: 'onStateChange' }[type]];
    callback?.(detail);
  }
  _setState(state) { this._state = state; this._emit('statechange', { state, currentTime: this.currentTime }); }
  _ensureContext() {
    if (!this.audioContext) {
      const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!Context) throw new Error('Web Audio API is unavailable.');
      this.audioContext = new Context({ latencyHint: 'interactive' });
    }
    if (this.audioContext.state === 'closed') throw new Error('AudioContext is closed.');
    if (!this._master) {
      this._master = this.audioContext.createGain(); this._analyser = this.audioContext.createAnalyser();
      this._master.gain.value = this._volume; this._analyser.fftSize = 2048;
      this._master.connect(this._analyser); this._analyser.connect(this._destination ?? this.audioContext.destination);
      this._meterData = new Float32Array(this._analyser.fftSize);
    }
    return this.audioContext;
  }

  async load(file, { signal } = {}) {
    this._assertAlive();
    this._controller?.abort(); this._halt();
    const generation = ++this._generation;
    const controller = new AbortController(); this._controller = controller;
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    this._buffers = []; this._channels = []; this._metadata = null; this._duration = 0; this._offset = 0;
    this._peak = 0; this._paddedFrames = 0; this._mode = null;
    this._setState('loading');
    const progress = detail => { if (generation === this._generation) this._emit('progress', detail); };
    try {
      combined.throwIfAborted();
      const metadata = await ADMPlayer.inspect(file, { signal: combined });
      combined.throwIfAborted();
      const channels = channelsFromMetadata(metadata);
      for (const warning of metadata.warnings) this._emit('warning', { message: warning });
      const decoded = await decodeAudio(file, metadata, { ...this.options, signal: combined, onProgress: progress });
      combined.throwIfAborted();
      if (generation !== this._generation) throw new DOMException('Superseded load.', 'AbortError');
      const context = this._ensureContext();
      const buffers = decoded.channelData.map(data => {
        const buffer = context.createBuffer(1, data.length, decoded.sampleRate);
        buffer.copyToChannel(data, 0); return buffer;
      });
      this._buffers = buffers; this._channels = channels; this._metadata = metadata;
      this._duration = decoded.duration; this._mode = decoded.mode;
      this._peak = Math.max(...decoded.peaks); this._paddedFrames = decoded.paddedFrames;
      if (decoded.paddedFrames) this._emit('warning', { message: `Decoder padded ${decoded.paddedFrames} trailing frames with silence.` });
      this._setState('ready'); this._emit('loaded', { metadata, duration: this.duration });
      progress({ phase: 'ready', fraction: 1 });
      return metadata;
    } catch (error) {
      if (generation === this._generation && this.state !== 'disposed') this._setState(error.name === 'AbortError' ? 'empty' : 'error');
      throw error;
    } finally { if (this._controller === controller) this._controller = null; }
  }
  cancelLoad() { this._assertAlive(); this._controller?.abort(); }
  async play({ offset = this.currentTime } = {}) {
    this._assertAlive();
    if (!this._buffers.length) throw new Error('Load audio before playing.');
    const context = this._ensureContext();
    const request = ++this._transport;
    await context.resume();
    if (request !== this._transport || this.state === 'disposed') return;
    this._halt(false);
    this._offset = clampNumber(offset, 0, this.duration);
    if (this._offset >= this.duration) { this._setState('ended'); return; }
    const scene = this.getSceneAt(this._offset);
    this._routes = scene.map(settings => createRoute(context, this._master, settings));
    this._startedAt = this._scheduleAutomation(this._offset);
    const run = this._transport;
    this._sources = this._buffers.map((buffer, index) => {
      const source = context.createBufferSource(); source.buffer = buffer;
      source.connect(this._routes[index].input);
      if (index === 0) source.onended = () => {
        if (run !== this._transport || this.state !== 'playing') return;
        this._offset = this.duration; this._halt(); this._setState('ended'); this._emit('ended', {});
      };
      source.start(this._startedAt, this._offset); return source;
    });
    this._setState('playing');
  }
  _halt(invalidate = true) {
    if (invalidate) ++this._transport;
    for (const source of this._sources) { source.onended = null; try { source.stop(); } catch {} source.disconnect(); }
    for (const route of this._routes) disconnectRoute(route, this.audioContext.currentTime);
    this._sources = []; this._routes = [];
  }
  pause() {
    this._assertAlive();
    if (this.state !== 'playing') { ++this._transport; return; }
    this._offset = this.currentTime; this._halt(); this._setState('paused');
  }
  stop() {
    this._assertAlive();
    this._controller?.abort(); this._halt(); this._offset = 0;
    if (this.state !== 'loading') this._setState(this._buffers.length ? 'ready' : 'empty');
  }
  async seek(seconds) {
    this._assertAlive();
    if (!this._buffers.length) throw new Error('Load audio before seeking.');
    if (!Number.isFinite(seconds)) throw new TypeError('Seek time must be finite.');
    const active = this.state === 'playing'; this._offset = clampNumber(seconds, 0, this.duration);
    if (active) await this.play({ offset: this._offset });
    else { this._halt(); if (this.state === 'ended') this._setState('ready'); }
    this._emit('seek', { currentTime: this.currentTime });
  }
  setVolume(value) {
    this._assertAlive();
    if (!Number.isFinite(value) || value < 0 || value > 4) throw new RangeError('Volume must be between 0 and 4.');
    this._volume = value;
    if (this._master) this._master.gain.setTargetAtTime(value, this.audioContext.currentTime, 0.01);
  }
  setListenerOrientation({ yaw = 0, pitch = 0 } = {}) {
    this._assertAlive();
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) throw new TypeError('Orientation must be finite.');
    this._orientation = { yaw: normalizeSignedDegrees(yaw), pitch: clampNumber(pitch, -60, 60) };
    this._reschedule();
  }
  setSpaceMode(mode) {
    this._assertAlive(); if (!['2d', '3d'].includes(mode)) throw new RangeError('Space mode must be 2d or 3d.');
    this._space = mode; this._reschedule();
  }
  setLayout(name) {
    this._assertAlive();
    if (this._metadata?.isAdmBwf) throw new Error('ADM track positions are controlled by metadata.');
    const preset = layouts[name];
    if (!preset || preset.count !== this._buffers.length) throw new Error('Layout must match the decoded track count.');
    const active = this.state === 'playing'; const offset = this.currentTime;
    this._channels = preset.channels.map(cloneChannel);
    if (active) return this.play({ offset });
  }
  getSceneAt(seconds) {
    return this._channels.map(channel => sceneState(channel, seconds));
  }
  _reschedule() {
    if (this.state === 'playing') this._scheduleAutomation(this.currentTime, true);
  }
  _scheduleAutomation(offset, running = false) {
    const began = this.audioContext.currentTime;
    const duration = this.duration - offset;
    if (duration <= 0) return;
    // Full AudioParam curves continue on the audio clock when UI rendering is suspended.
    const count = Math.max(2, Math.ceil(duration * 50) + 1);
    const automation = this._channels.map((channel, index) => {
      const params = this._routes[index].params;
      const keys = Object.keys(params);
      const curves = Object.fromEntries(keys.map(key => [key, new Float32Array(count)]));
      const scratch = { ...channel, admTimelineCursor: 0 };
      for (let i = 0; i < count; i++) {
        const settings = sceneState(scratch, offset + i * duration / (count - 1));
        const values = routeValues(settings, this._orientation, this._space);
        for (const key of keys) curves[key][i] = values[key];
      }
      return { params, keys, curves };
    });
    const at = this.audioContext.currentTime + 0.03;
    const skipped = running ? Math.min(count - 2, Math.ceil(Math.max(0, at - began) / duration * (count - 1))) : 0;
    const remaining = duration * (count - 1 - skipped) / (count - 1);
    for (const { params, keys, curves } of automation) for (const key of keys) {
      const param = params[key]; const values = curves[key].subarray(skipped);
      param.cancelScheduledValues(0);
      param.setValueAtTime(values[0], this.audioContext.currentTime);
      param.setValueCurveAtTime(values, at, remaining);
    }
    return at;
  }
  getLevels() {
    const peak = (analyser, data) => {
      if (!analyser) return 0;
      analyser.getFloatTimeDomainData(data);
      let level = 0; for (const value of data) level = Math.max(level, Math.abs(value)); return level;
    };
    return { master: peak(this._analyser, this._meterData), channels: this._routes.map(route => peak(route.analyser, route.meterData)) };
  }
  async dispose() {
    if (this.state === 'disposed') return;
    ++this._generation; this._controller?.abort(); this._halt();
    this._buffers = []; this._channels = []; this._metadata = null; this._duration = 0; this._offset = 0;
    this._master?.disconnect(); this._analyser?.disconnect(); this._master = null; this._analyser = null;
    this._setState('disposed');
    if (this._ownsContext && this.audioContext && this.audioContext.state !== 'closed') await this.audioContext.close();
  }
}

function cloneChannel(channel, index) {
  return { label: channel.label || `T${index + 1}`, role: channel.role || 'PCM track', gain: channel.gain ?? 1,
    azimuth: channel.azimuth ?? 0, elevation: channel.elevation ?? 0, distance: channel.distance ?? 1.2,
    lfe: Boolean(channel.lfe), extent: normalizeExtent(channel.extent), sourceChannelIndex: index,
    admTimeline: channel.admTimeline ?? [], admObject: channel.admObject ?? null };
}
function channelsFromMetadata(info) {
  const support = playbackSupport(info);
  if (!support.supported) throw new Error(support.reason);
  const count = info.format.channelCount;
  if (info.isAdmBwf) {
    const channels = info.adm?.monitorChannels ?? [];
    const mapped = new Map();
    for (const channel of channels) {
      const index = channel.sourceChannelIndex;
      if (!Number.isInteger(index) || index < 0 || index >= count || mapped.has(index)) throw new Error('Invalid or ambiguous chna track mapping.');
      mapped.set(index, channel);
    }
    if (mapped.size !== count) throw new Error('ADM does not map every PCM track; generic placement is not used silently.');
    return Array.from({ length: count }, (_, i) => cloneChannel(mapped.get(i), i));
  }
  const masked = info.format.channelMaskChannels;
  const preset = Object.values(layouts).find(value => value.count === count);
  return Array.from({ length: count }, (_, i) => cloneChannel(
    masked?.length === count ? detectedSpeakerPositions[masked[i].label] ?? { label: masked[i].label } :
    preset?.channels[i] ?? { azimuth: i / count * 360 - 180 }, i));
}
function sceneState(channel, seconds) {
  const frame = admTimelineStateAt(channel, seconds);
  return { ...channel, ...(frame?.position ?? {}), gain: frame?.gain ?? channel.gain,
    extent: frame?.extent ?? channel.extent, outputMode: channelOutputMode(channel) };
}
