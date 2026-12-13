import { clampNumber, normalizeExtent } from './math.js';

export const channelOutputMode = settings => settings.lfe ? 'non-directional' : 'spatial';

export function audioPosition(settings, orientation = { yaw: 0, pitch: 0 }, space = '3d') {
  const az = settings.azimuth * Math.PI / 180;
  const el = (space === '3d' ? settings.elevation : 0) * Math.PI / 180;
  const radius = Math.max(0.1, settings.distance);
  const x = Math.sin(az) * Math.cos(el) * radius;
  const y = Math.sin(el) * radius;
  const z = -Math.cos(az) * Math.cos(el) * radius;
  const yaw = orientation.yaw * Math.PI / 180, pitch = orientation.pitch * Math.PI / 180;
  const rx = x * Math.cos(yaw) + z * Math.sin(yaw);
  const rz = z * Math.cos(yaw) - x * Math.sin(yaw);
  return { x: rx, y: y * Math.cos(pitch) + rz * Math.sin(pitch), z: rz * Math.cos(pitch) - y * Math.sin(pitch) };
}
export function spreadSettings(settings, direction) {
  const extent = normalizeExtent(settings.extent);
  return {
    ...settings,
    azimuth: settings.azimuth + Math.min(180, extent.width) * 0.5 * direction,
    elevation: clampNumber(settings.elevation + Math.min(180, extent.height) * 0.2 * direction, -90, 90),
    distance: clampNumber(settings.distance + Math.min(180, extent.depth) / 180 * direction * 0.25, 0.25, 5),
  };
}
export function spreadGains(settings) {
  const extent = normalizeExtent(settings.extent);
  const sidePower = settings.lfe ? 0 : clampNumber(Math.max(extent.width, extent.height, extent.depth) / 180, 0, 1) * 0.65;
  return { center: Math.sqrt(1 - sidePower), side: Math.sqrt(sidePower / 2) };
}

export function createRoute(context, destination, settings) {
  const input = context.createGain(), analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  input.connect(analyser);
  const nodes = [input, analyser], params = { gain: input.gain };
  if (channelOutputMode(settings) === 'non-directional') {
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 120; filter.Q.value = 0.707;
    analyser.connect(filter); filter.connect(destination); nodes.push(filter);
  } else {
    for (const name of ['center', 'left', 'right']) {
      const gain = context.createGain(), panner = context.createPanner();
      panner.panningModel = 'HRTF'; panner.distanceModel = 'inverse';
      panner.refDistance = 1; panner.maxDistance = 30; panner.rolloffFactor = 0.18;
      panner.coneInnerAngle = 360; panner.coneOuterAngle = 360;
      analyser.connect(gain); gain.connect(panner); panner.connect(destination);
      nodes.push(gain, panner);
      params[`${name}Gain`] = gain.gain;
      params[`${name}X`] = panner.positionX; params[`${name}Y`] = panner.positionY; params[`${name}Z`] = panner.positionZ;
    }
  }
  return { input, analyser, nodes, params, meterData: new Float32Array(analyser.fftSize) };
}

export function routeValues(settings, orientation, space) {
  const values = { gain: settings.gain ?? 1 };
  if (channelOutputMode(settings) === 'non-directional') return values;
  const spread = spreadGains(settings);
  for (const [name, direction] of [['center', 0], ['left', -1], ['right', 1]]) {
    const point = audioPosition(direction ? spreadSettings(settings, direction) : settings, orientation, space);
    values[`${name}Gain`] = direction ? spread.side : spread.center;
    values[`${name}X`] = point.x; values[`${name}Y`] = point.y; values[`${name}Z`] = point.z;
  }
  return values;
}

export function disconnectRoute(route, time) {
  for (const param of Object.values(route.params)) param.cancelScheduledValues(time);
  for (const node of route.nodes) node.disconnect();
}
