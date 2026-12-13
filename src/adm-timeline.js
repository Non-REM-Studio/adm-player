import { clampNumber, normalizeExtent, normalizeSignedDegrees } from './math.js';
export function admTimelineStateAt(settings, elapsed) {
  const timeline = settings.admTimeline;
  if (!timeline?.length) return null;

  let cursor = Math.floor(clampNumber(settings.admTimelineCursor || 0, 0, timeline.length - 1));
  while (cursor > 0 && elapsed < timeline[cursor].start) {
    cursor -= 1;
  }
  while (cursor < timeline.length - 1 && elapsed >= timeline[cursor + 1].start) {
    cursor += 1;
  }
  settings.admTimelineCursor = cursor;

  const frame = timeline[cursor];
  const nextFrame = timeline[cursor + 1] || null;
  const previousFrame = timeline[cursor - 1] || null;
  if (frame.jumpPosition) {
    const interpolationLength = Number.isFinite(frame.interpolationLength)
      ? Math.max(0, frame.interpolationLength)
      : 0;
    if (previousFrame && interpolationLength > 0 && elapsed < frame.start + interpolationLength) {
      const ratio = clampNumber((elapsed - frame.start) / interpolationLength, 0, 1);
      return withAdmSmoothing(
        interpolateAdmFrame(previousFrame, frame, ratio),
        Math.max(0, frame.start + interpolationLength - elapsed),
      );
    }
    return withAdmSmoothing(interpolateAdmFrame(frame, null, 0), 0);
  }

  const duration = Number.isFinite(frame.end) ? frame.end - frame.start : 0;
  const ratio = nextFrame && duration > 0 && !frame.jumpPosition
    ? clampNumber((elapsed - frame.start) / duration, 0, 1)
    : 0;

  return withAdmSmoothing(interpolateAdmFrame(frame, nextFrame, ratio), 0);
}

function withAdmSmoothing(frameState, smoothingSeconds) {
  return {
    ...frameState,
    smoothingSeconds,
  };
}

function interpolateAdmFrame(frame, nextFrame, ratio) {
  return {
    position: interpolateAdmPosition(frame.position, nextFrame?.position, ratio),
    gain: interpolateNumber(frame.gain, nextFrame?.gain, ratio, 1),
    extent: interpolateExtent(frame.extent, nextFrame?.extent, ratio),
  };
}

function interpolateAdmPosition(from, to, ratio) {
  if (!from && !to) return null;
  if (!from) return to;
  if (!to || ratio <= 0) return from;

  return {
    azimuth: normalizeSignedDegrees(from.azimuth + normalizeSignedDegrees(to.azimuth - from.azimuth) * ratio),
    elevation: interpolateNumber(from.elevation, to.elevation, ratio, 0),
    distance: interpolateNumber(from.distance, to.distance, ratio, 1),
  };
}

function interpolateExtent(from, to, ratio) {
  const fromExtent = normalizeExtent(from);
  const toExtent = normalizeExtent(to || fromExtent);
  return {
    width: interpolateNumber(fromExtent.width, toExtent.width, ratio, 0),
    height: interpolateNumber(fromExtent.height, toExtent.height, ratio, 0),
    depth: interpolateNumber(fromExtent.depth, toExtent.depth, ratio, 0),
  };
}

function interpolateNumber(from, to, ratio, fallback) {
  const start = Number.isFinite(from) ? from : fallback;
  const end = Number.isFinite(to) ? to : start;
  return start + (end - start) * clampNumber(ratio, 0, 1);
}
