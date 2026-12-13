export function normalizeExtent(extent) {
  return {
    width: clampNumber(Number(extent?.width) || 0, 0, 360),
    height: clampNumber(Number(extent?.height) || 0, 0, 360),
    depth: clampNumber(Number(extent?.depth) || 0, 0, 360),
  };
}

export function clampNumber(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function normalizeSignedDegrees(value) {
  let normalized = Number(value) || 0;
  while (normalized > 180) normalized -= 360;
  while (normalized <= -180) normalized += 360;
  return normalized;
}
