/* Copyright (c) 2026 Takayuki Noami / Non-REM Studio. SPDX-License-Identifier: MIT */
'use strict';
const $ = id => document.getElementById(id);
const demoUrl = 'assets/SurroundDEMO_v1.opus';
let player, currentFile, busy = false, controller, previewingSeek = false, lastTableUpdate = 0;
const logLines = [];
const clock = value => `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, '0')}`;
function log(message) {
  logLines.unshift(`${new Date().toLocaleTimeString()}  ${message}`);
  $('eventLog').textContent = logLines.slice(0, 80).join('\n');
}
function status(message) { $('status').textContent = message; }
function makePlayer() {
  player = new ADMPlayer({
    onProgress: progress => { $('progressBar').style.width = `${progress.fraction * 100}%`; status(`${progress.phase} ${Math.round(progress.fraction * 100)}%`); },
    onWarning: warning => log(`warning: ${warning.message}`),
    onStateChange: detail => { $('stateBadge').textContent = detail.state; log(`state → ${detail.state}`); refreshControls(); },
  });
  player.setVolume(Number($('volume').value));
  player.setSpaceMode($('space').value);
  player.setListenerOrientation({ yaw: Number($('yaw').value), pitch: Number($('pitch').value) });
  // For inspecting this demo from DevTools; all audio operations use the public API.
  window.demoPlayer = player;
}
function refreshControls() {
  const loaded = player && player.duration > 0 && player.state !== 'disposed';
  $('play').disabled = !loaded || busy || player.state === 'playing';
  $('pause').disabled = !loaded || player.state !== 'playing';
  $('stop').disabled = !loaded;
  $('seek').disabled = !loaded;
  for (const id of ['demo', 'prepare', 'inspect', 'decode', 'file', 'dispose']) $(id).disabled = busy;
  $('cancel').disabled = !busy;
}
async function action(work) {
  if (busy) return;
  busy = true; refreshControls();
  controller = new AbortController();
  try { await work(controller.signal); }
  catch (error) { status(error.name === 'AbortError' ? '準備を中断しました' : error.message); log(`${error.name}: ${error.message}`); }
  finally { controller = null; busy = false; refreshControls(); }
}
function metadataSummary(info) {
  return { fileName: info.fileName, kind: info.kind, isAdmBwf: info.isAdmBwf, format: info.format,
    playbackSupport: info.playbackSupport, counts: info.adm?.counts, types: info.adm?.typeDefinitions,
    tracks: info.adm?.monitorChannels?.map(channel => ({ label: channel.label, track: channel.sourceChannelIndex + 1,
      ...channel.admObject, blocks: channel.admTimeline.length, extent: channel.extent,
      position: { azimuth: channel.azimuth, elevation: channel.elevation, distance: channel.distance } })),
    chna: info.chna, warnings: info.warnings };
}
function showMetadata(info) {
  $('metadataText').textContent = JSON.stringify(metadataSummary(info), null, 2);
  log(`inspect: ${info.kind}, ${info.format?.channelCount || 0}ch, XML=${Boolean(info.adm)}`);
}
async function prepare(signal) {
  if (!currentFile) throw new Error('音源を選択してください。');
  if (player.state === 'disposed') makePlayer();
  const info = await player.load(currentFile, { signal });
  showMetadata(info); $('seek').max = player.duration; $('seek').value = 0;
  rebuildTrackTable(); updateLayouts();
  status(`${info.format.channelCount} tracks / ${clock(player.duration)} — 再生ボタンで開始`);
}
async function chooseDemo(signal) {
  const response = await fetch(demoUrl, { signal });
  if (!response.ok) throw new Error('デモ音源が見つかりません。npm run demo:prepare を実行してください。');
  currentFile = new File([await response.blob()], 'SurroundDEMO_v1.opus', { type: 'audio/ogg' });
  $('fileName').textContent = currentFile.name;
  await prepare(signal);
}
function updateLayouts() {
  $('layout').replaceChildren(new Option('ADM / 自動検出', 'auto'));
  for (const [name, layout] of Object.entries(ADMPlayer.layouts)) {
    if (layout.count === player.channels.length) $('layout').add(new Option(name, name));
  }
  $('layout').disabled = !player.duration || player.metadata.isAdmBwf;
}
function rebuildTrackTable() {
  $('trackRows').replaceChildren();
  player.channels.forEach((channel, index) => {
    const row = document.createElement('tr');
    for (let i = 0; i < 8; i++) row.append(document.createElement('td'));
    row.cells[0].append(document.createTextNode(`${index + 1}. ${channel.label}`));
    const uid = document.createElement('small'); uid.textContent = channel.admObject?.audioTrackUID || 'PCM'; row.cells[0].append(uid);
    row.cells[1].textContent = channel.lfe ? 'LFE' : channel.admObject?.typeDefinition || 'PCM';
    if (channel.outputMode === 'non-directional') {
      const mode = document.createElement('small'); mode.textContent = '非方向出力'; row.cells[1].append(mode);
    }
    const meter = document.createElement('span'); meter.className = 'level'; meter.append(document.createElement('i')); row.cells[7].append(meter);
    $('trackRows').append(row);
  });
  $('trackCount').textContent = player.channels.length;
}
$('demo').onclick = () => action(chooseDemo);
$('prepare').onclick = () => action(prepare);
$('file').onchange = () => {
  if (!$('file').files[0]) return;
  currentFile = $('file').files[0]; $('fileName').textContent = currentFile.name;
  action(prepare);
};
$('inspect').onclick = () => action(async signal => {
  if (!currentFile) throw new Error('音源を選択してください。');
  const info = await ADMPlayer.inspect(currentFile, { signal }); showMetadata(info);
  status(`メタデータ検査完了 / ${info.format?.channelCount || 0} tracks`);
  selectTab('metadata');
});
$('decode').onclick = () => action(async signal => {
  if (!currentFile) throw new Error('音源を選択してください。');
  await player.dispose(); makePlayer(); rebuildTrackTable();
  const decoded = await ADMPlayer.decode(currentFile, { signal, onProgress: progress => {
    $('progressBar').style.width = `${progress.fraction * 100}%`; status(`${progress.phase} ${Math.round(progress.fraction * 100)}%`);
  } });
  showMetadata(decoded.metadata);
  log(`decode only: ${decoded.channelData.length} tracks / ${decoded.sampleRate}Hz / ${decoded.duration}s / peak ${Math.max(...decoded.peaks).toFixed(4)} / padded ${decoded.paddedFrames} frames / AudioContext=${player.audioContext}`);
  status('デコード確認完了。再生するには「再生用に準備」を押してください。');
  selectTab('events');
});
$('cancel').onclick = () => { controller?.abort(); player.cancelLoad(); };
$('play').onclick = async () => { try { await player.play({ offset: player.state === 'ended' ? 0 : player.currentTime }); } catch (error) { status(error.message); } };
$('pause').onclick = () => player.pause();
$('stop').onclick = () => player.stop();
$('seek').oninput = () => { previewingSeek = true; $('clock').textContent = `${clock(Number($('seek').value))} / ${clock(player.duration)}`; };
$('seek').onchange = async () => { try { await player.seek(Number($('seek').value)); } catch (error) { status(error.message); } finally { previewingSeek = false; } };
$('volume').oninput = () => { player.setVolume(Number($('volume').value)); $('volumeValue').value = player.volume.toFixed(2); };
function orientation() {
  player.setListenerOrientation({ yaw: Number($('yaw').value), pitch: Number($('pitch').value) });
  $('yawValue').value = `${$('yaw').value}°`; $('pitchValue').value = `${$('pitch').value}°`;
}
$('yaw').onchange = orientation; $('pitch').onchange = orientation;
$('yaw').oninput = () => { $('yawValue').value = `${$('yaw').value}°`; };
$('pitch').oninput = () => { $('pitchValue').value = `${$('pitch').value}°`; };
$('reset').onclick = () => { $('yaw').value = $('pitch').value = 0; orientation(); };
$('space').onchange = () => player.setSpaceMode($('space').value);
$('layout').onchange = async () => {
  if ($('layout').value !== 'auto') {
    await player.setLayout($('layout').value);
    rebuildTrackTable();
  }
};
$('dispose').onclick = () => action(async () => {
  await player.dispose(); log('dispose: context closed and buffers released'); makePlayer(); rebuildTrackTable();
  $('seek').value = 0; $('seek').max = 0; status('解放済み。音源を準備すると再利用できます。');
});
function selectTab(name) {
  for (const button of document.querySelectorAll('[data-tab]')) {
    button.classList.toggle('active', button.dataset.tab === name);
    $(button.dataset.tab).hidden = button.dataset.tab !== name;
  }
}
document.querySelectorAll('[data-tab]').forEach(button => { button.onclick = () => selectTab(button.dataset.tab); });

const canvas = $('stage'), ctx = canvas.getContext('2d');
function renderStage(scene, levels) {
  const w = canvas.clientWidth, h = canvas.clientHeight, dpr = devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  const cx = w / 2, cy = h * 0.57, scale = Math.min(w * 0.13, h * 0.18);
  const yaw = player.orientation.yaw * Math.PI / 180, pitch = player.orientation.pitch * Math.PI / 180;
  const point = channel => {
    const az = channel.azimuth * Math.PI / 180 - yaw, el = (player.spaceMode === '3d' ? channel.elevation : 0) * Math.PI / 180;
    const y = Math.sin(el) * channel.distance, z = -Math.cos(az) * Math.cos(el) * channel.distance;
    const ry = y * Math.cos(pitch) + z * Math.sin(pitch), rz = z * Math.cos(pitch) - y * Math.sin(pitch);
    return { x: cx + Math.sin(az) * Math.cos(el) * channel.distance * scale, y: cy + rz * scale * 0.55 - ry * scale * 0.9 };
  };
  ctx.lineWidth = 1; ctx.strokeStyle = '#2b3d4e';
  for (const radius of [0.5, 1, 1.5, 2, 3]) { ctx.beginPath(); ctx.ellipse(cx, cy, radius * scale, radius * scale * 0.55, 0, 0, Math.PI * 2); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(cx - scale * 3, cy); ctx.lineTo(cx + scale * 3, cy); ctx.moveTo(cx, cy - scale * 1.65); ctx.lineTo(cx, cy + scale * 1.65); ctx.stroke();
  ctx.fillStyle = '#71899e'; ctx.font = '10px system-ui'; ctx.textAlign = 'center'; ctx.fillText('FRONT', cx, cy - scale * 1.7 - 12);
  ctx.beginPath(); ctx.moveTo(cx, cy - 9); ctx.lineTo(cx - 6, cy + 5); ctx.lineTo(cx + 6, cy + 5); ctx.closePath(); ctx.fillStyle = '#d8e5ee'; ctx.fill();
  const labelBoxes = [];
  scene.forEach((channel, index) => {
    if (channel.outputMode === 'non-directional') return;
    const p = point(channel), level = levels.channels[index] || 0;
    const color = channel.lfe ? '#efb47e' : channel.admObject?.typeDefinition === 'Objects' ? '#90d8bd' : '#77bfff';
    ctx.strokeStyle = '#263d4e'; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(p.x, p.y); ctx.stroke();
    if (channel.extent.width > 0) { ctx.globalAlpha = 0.12; ctx.fillStyle = color; ctx.beginPath(); ctx.arc(p.x, p.y, 7 + Math.min(60, channel.extent.width / 4), 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
    ctx.shadowColor = color; ctx.shadowBlur = level * 35; ctx.fillStyle = color; ctx.beginPath(); ctx.arc(p.x, p.y, 3 + Math.min(6, level * 12), 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
    const label = `${index + 1}`;
    ctx.font = '10px system-ui';
    for (const [dx, dy] of [[0, -13], [12, -13], [-12, -13], [0, 20], [24, 0], [-24, 0], [0, -28], [24, 20], [-24, 20]]) {
      const box = { x: p.x + dx - 8, y: p.y + dy - 9, w: 16, h: 12 };
      if (labelBoxes.some(other => box.x < other.x + other.w && box.x + box.w > other.x && box.y < other.y + other.h && box.y + box.h > other.y)) continue;
      labelBoxes.push(box); ctx.fillText(label, p.x + dx, p.y + dy); break;
    }
  });
}
function renderNonDirectional(scene, levels) {
  const output = $('nonDirectional');
  const tracks = scene.map((channel, index) => ({ channel, index })).filter(({ channel }) => channel.outputMode === 'non-directional');
  output.hidden = !tracks.length;
  const key = tracks.map(({ index }) => index).join(',');
  if (output.dataset.tracks !== key) {
    output.dataset.tracks = key; output.replaceChildren();
    if (tracks.length) {
      const label = document.createElement('strong'); label.textContent = '非方向出力 · 方向・距離なし'; output.append(label);
      for (const { channel, index } of tracks) {
        const item = document.createElement('span'); item.append(document.createTextNode(`${index + 1}. ${channel.lfe ? 'LFE' : channel.label}`));
        const meter = document.createElement('span'); meter.className = 'level'; meter.append(document.createElement('i')); item.append(meter); output.append(item);
      }
    }
  }
  output.querySelectorAll('.level i').forEach((meter, i) => { meter.style.width = `${Math.min(100, (levels.channels[tracks[i].index] || 0) * 100)}%`; });
}
function render(time) {
  const scene = player.channels, levels = player.getLevels(), diagnostics = player.diagnostics;
  renderStage(scene, levels);
  renderNonDirectional(scene, levels);
  $('masterMeter').style.width = `${Math.min(100, levels.master * 100)}%`;
  if (!previewingSeek) { $('seek').value = player.currentTime; $('clock').textContent = `${clock(player.currentTime)} / ${clock(player.duration)}`; }
  if (time - lastTableUpdate > 150) {
    lastTableUpdate = time;
    $('sceneSummary').textContent = `${scene.length} tracks · ${diagnostics.mode || '未準備'} · ${player.spaceMode.toUpperCase()}`;
    const rows = $('trackRows').rows;
    scene.forEach((channel, i) => {
      const row = rows[i]; if (!row) return;
      const nonDirectional = channel.outputMode === 'non-directional';
      const sourcePosition = `ADM元座標: azimuth ${channel.azimuth.toFixed(1)}°, elevation ${channel.elevation.toFixed(1)}°, distance ${channel.distance.toFixed(2)}`;
      row.cells[2].textContent = nonDirectional ? '—' : `${channel.azimuth.toFixed(1)}°`;
      row.cells[3].textContent = nonDirectional ? '—' : `${channel.elevation.toFixed(1)}°`;
      row.cells[4].textContent = nonDirectional ? '—' : channel.distance.toFixed(2);
      for (const cell of [row.cells[2], row.cells[3], row.cells[4]]) cell.title = nonDirectional ? `非方向出力のため再生には使用しません。${sourcePosition}` : '';
      row.cells[5].textContent = channel.gain.toFixed(3);
      row.cells[6].textContent = nonDirectional ? '—' : ['width', 'height', 'depth'].map(key => channel.extent[key].toFixed(1)).join(' / ');
      row.cells[7].firstChild.firstChild.style.width = `${Math.min(100, (levels.channels[i] || 0) * 100)}%`;
    });
    $('diagnostics').replaceChildren();
    for (const [key, value] of [['AudioContext', diagnostics.contextState], ['Engine', diagnostics.mode || '—'], ['Tracks', diagnostics.tracks], ['Sample rate', player.metadata?.format.sampleRate || '—'], ['PCM peak', diagnostics.decodedPeak.toFixed(4)], ['Padding', `${diagnostics.paddedFrames} frames`]]) {
      const term = document.createElement('dt'), detail = document.createElement('dd'); term.textContent = key; detail.textContent = value; $('diagnostics').append(term, detail);
    }
  }
  requestAnimationFrame(render);
}
makePlayer(); requestAnimationFrame(render); action(chooseDemo);
