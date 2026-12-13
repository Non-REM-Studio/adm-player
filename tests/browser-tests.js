import { pcmWave } from './fixtures.mjs';
import { audioPosition } from '../src/spatial.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (value, message) => { if (!value) throw new Error(message); };
const near = (a, b, epsilon = 0.03) => Math.abs(a - b) <= epsilon;
const tinyXml = `<ebuCoreMain><audioFormatExtended>
<audioProgramme audioProgrammeID="APR_1001" audioProgrammeName="Synthetic"/>
<audioObject audioObjectID="AO_1001" audioObjectName="Test object"><audioPackFormatIDRef>AP_00030001</audioPackFormatIDRef><audioTrackUIDRef>ATU_00000001</audioTrackUIDRef></audioObject>
<audioPackFormat audioPackFormatID="AP_00030001" typeDefinition="Objects"><audioChannelFormatIDRef>AC_00030001</audioChannelFormatIDRef></audioPackFormat>
<audioChannelFormat audioChannelFormatID="AC_00030001" audioChannelFormatName="Test" typeDefinition="Objects">
<audioBlockFormat audioBlockFormatID="AB_00030001_00000001" rtime="00:00:00.00000" duration="00:00:00.10000"><position coordinate="azimuth">-30</position><position coordinate="elevation">20</position><position coordinate="distance">1</position><gain>1</gain><width>30</width></audioBlockFormat>
<audioBlockFormat audioBlockFormatID="AB_00030001_00000002" rtime="00:00:00.10000" duration="00:00:00.10000"><position coordinate="azimuth">30</position><position coordinate="elevation">0</position><position coordinate="distance">1</position><gain>0.5</gain><width>60</width></audioBlockFormat>
</audioChannelFormat><audioTrackUID UID="ATU_00000001"><audioChannelFormatIDRef>AC_00030001</audioChannelFormatIDRef><audioPackFormatIDRef>AP_00030001</audioPackFormatIDRef></audioTrackUID>
</audioFormatExtended></ebuCoreMain>`;
export function tinyAdm(seconds = 0.2) {
  const chna = new Uint8Array(44), view = new DataView(chna.buffer), encoder = new TextEncoder();
  view.setUint16(0, 1, true); view.setUint16(2, 1, true); view.setUint16(4, 1, true);
  chna.set(encoder.encode('ATU_00000001'), 6); chna.set(encoder.encode('AC_00030001'), 18); chna.set(encoder.encode('AP_00030001'), 32);
  const half = `00:00:${(seconds / 2).toFixed(5).padStart(8, '0')}`;
  return pcmWave({ channels: 1, frames: Math.round(seconds * 48000), xml: tinyXml.replaceAll('00:00:00.10000', half), chna });
}

export async function runBrowserVerification(progress = () => {}) {
  const result = { dateJst: '2026-10-02', browser: navigator.userAgent, checks: [], listening: 'Not performed' };
  const context = new AudioContext(); await context.resume();
  const player = new ADMPlayer({ audioContext: context });
  const pass = name => { result.checks.push(name); progress(`PASS: ${name}`); };
  try {
    const response = await fetch('../examples/demo/assets/SurroundDEMO_v1.opus'); check(response.ok, 'Missing local Ogg demo.');
    const file = new File([await response.blob()], 'SurroundDEMO_v1.opus');
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    result.sampleSha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    check(result.sampleSha256 === 'c99690ebdac3630d1b191d336733dc18902739956ebcd00ec166b35fc9ea59d4', 'Sample changed.');
    const info = await ADMPlayer.inspect(file);
    check(info.adm.counts.audioTrackUID === 24 && info.adm.counts.audioBlockFormat === 21429, 'ADM XML counts differ.');
    check(info.chna.entries.length === 24 && info.adm.monitorChannels.length === 24, 'Track mapping differs.');
    check(info.warnings.length === 0 && info.playbackSupport.supported, 'Unexpected metadata warnings.');
    pass('real Ogg inspect: XML, 24 UID/chna mappings, 21429 blocks');
    await player.load(file); check(player.state === 'ready' && player.duration === 122, 'Ogg load failed.');
    check(player.currentTime === 0 && player._sources.length === 0, 'Load started playback.');
    check(near(player.diagnostics.decodedPeak, 0.7380533218383789, 1e-6), 'PCM peak differs from baseline.');
    check(player.diagnostics.paddedFrames === 312, 'Padding differs from baseline.');
    result.decode = { tracks: player.channels.length, duration: player.duration, sampleRate: info.format.sampleRate, peak: player.diagnostics.decodedPeak, paddedFrames: player.diagnostics.paddedFrames };
    pass('real Ogg load: 24 tracks, 122 seconds, baseline peak and 312-frame padding; no autoplay');
    check(player.getSceneAt(0).some((channel, i) => !near(channel.azimuth, player.getSceneAt(30)[i].azimuth, 1)), 'Metadata scene does not change.');
    await player.play({ offset: 7 }); await sleep(400);
    const levels = player.getLevels(); check(levels.master > 0.001, 'No Web Audio signal.');
    check(player._sources.length === 24 && player.state === 'playing', 'Not all tracks started.');
    result.outputPeakAt7Seconds = levels.master;
    pass('real-time Web Audio output and 24 mono sources');
    player.pause(); const paused = player.currentTime; await sleep(100); check(player.currentTime === paused, 'Pause position drifted.');
    await player.seek(30); check(player.currentTime === 30, 'Paused seek failed.');
    await player.play(); await sleep(150); check(player.currentTime >= 30, 'Play after seek failed.');
    player.setListenerOrientation({ yaw: 45, pitch: 15 }); player.setSpaceMode('2d'); player.setVolume(0.3); await sleep(100);
    check(player.orientation.yaw === 45 && player.spaceMode === '2d' && player.volume === 0.3, 'Controls failed.');
    check(near(player._master.gain.value, 0.3, 0.01), 'Volume AudioParam failed.');
    pass('pause, seek, restart, orientation, 2d/3d, volume');
    await player.seek(121.8); await sleep(500); check(player.state === 'ended' && player.currentTime === 122, 'Natural end failed.');
    player.stop(); check(player.currentTime === 0 && player._sources.length === 0 && player._routes.length === 0, 'Stop did not release routes.');
    pass('seek to end, natural end, stop and route cleanup');
    const canceled = player.load(file).catch(error => error.name); player.cancelLoad();
    check(await canceled === 'AbortError' && player.state === 'empty', 'Load cancellation failed.');
    pass('Ogg load cancellation');

    const adm = tinyAdm(); const tinyInfo = await ADMPlayer.inspect(adm);
    check(tinyInfo.isAdmBwf && tinyInfo.adm.monitorChannels[0].admTimeline.length === 2, 'Artificial ADM BWF parse failed.');
    await player.load(adm); check(player.channels.length === 1 && near(player.duration, 0.2), 'ADM PCM load failed.');
    await player.play(); await sleep(70);
    const state = player.channels[0], expected = audioPosition(state, player.orientation, player.spaceMode);
    const pannerX = player._routes[0]?.params.centerX.value;
    check(Number.isFinite(pannerX) && near(pannerX, expected.x, 0.12), 'AudioParam and timeline positions differ.');
    check(near(player._routes[0].params.gain.value, state.gain, 0.12), 'Gain curve differs from ADM.');
    const expectedSpread = Math.sqrt(1 - Math.min(1, state.extent.width / 180) * 0.65);
    check(near(player._routes[0].params.centerGain.value, expectedSpread, 0.12), 'Extent curve differs from ADM.');
    await sleep(220); check(player.state === 'ended', 'Artificial BWF natural end failed.');
    pass('artificial ADM BWF PCM: XML/chna, moving position/gain/extent, AudioParam curve, natural end');

    const a = new ADMPlayer({ audioContext: context }), b = new ADMPlayer({ destination: context.destination });
    try {
      await Promise.all([a.load(pcmWave({ channels: 6, frames: 48000 })), b.load(pcmWave({ channels: 1, frames: 48000 }))]);
      check(a.channels[3].lfe && a.channels[4].azimuth === -110, '5.1 channel order changed.');
      await a.play(); await a.setLayout('fiveOne'); a.setListenerOrientation({ yaw: 90 });
      check(b.orientation.yaw === 0 && b.volume === 0.85, 'Instances share controls.');
      await b.play(); await sleep(100); check(b.getLevels().master > 0, 'Second player output missing.');
      await a.dispose(); check(context.state === 'running' && b.state === 'playing', 'Borrowed context was closed.');
      pass('PCM 5.1/LFE, layout, independent instances, borrowed/destination context');
    } finally { await a.dispose(); await b.dispose(); }

    let didAbort = false;
    const controller = new AbortController();
    try { await ADMPlayer.decode(pcmWave({ frames: 200000 }), { signal: controller.signal, onProgress: () => controller.abort() }); }
    catch (error) { didAbort = error.name === 'AbortError'; }
    check(didAbort, 'Mid-decode cancellation failed.');
    pass('mid-decode cancellation');
    const old = player.load(pcmWave({ channels: 2, frames: 200000 })).catch(error => error.name);
    const newer = player.load(pcmWave({ channels: 1 })); check(await old === 'AbortError', 'Old load was not canceled.'); await newer;
    check(player.channels.length === 1, 'Load race changed final input.');
    await player.dispose(); check(context.state === 'running' && player.state === 'disposed' && player._buffers.length === 0, 'Borrowed dispose failed.');
    const owned = new ADMPlayer(); await owned.load(pcmWave()); await owned.dispose(); check(owned.audioContext.state === 'closed', 'Owned context not closed.');
    pass('load race, re-load, borrowed disposal, owned context close');
    result.status = 'passed'; return result;
  } finally { await player.dispose(); await context.close(); }
}
