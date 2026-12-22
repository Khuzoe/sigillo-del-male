import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import OpusScript from 'opusscript';
import { createRecorder } from './index.mjs';
import { captureVoice, permitted, slashCommand, panelPayload } from './transport.mjs';
import { Capture, rate } from './tracks.mjs';

const gm = { discordId: '100000000000000000', name: 'Maestro', character: 'DM' };
const hero = { discordId: '200000000000000000', name: 'Giocatore', character: 'Eroe' };
const token = 'unit-test-no-secret';
const config = {
  campaignId: 'test', token, guildId: '300000000000000000', voiceId: '400000000000000000',
  textId: '500000000000000000', operators: [gm.discordId], members: [gm, hero]
};
const pcm = value => {
  const buffer = Buffer.alloc(640);
  for (let i = 0; i < 640; i += 2) buffer.writeInt16LE(value, i);
  return buffer;
};
const ms = (buffer, at) => buffer.readInt16LE(44 + Math.round(at * rate / 1000) * 2);

function harness(onFinish) {
  const test = { now: 0, directory: mkdtempSync(join(tmpdir(), 'khz-voice-')), sent: [], updates: [], finished: [] };
  test.recorder = createRecorder({
    directory: test.directory, clock: () => test.now,
    onFinish: onFinish || (data => test.finished.push(data)),
    onStatus: status => test.updates.push(status),
    transport: async (settings, provided, controls, sink) => {
      assert.equal(provided, token);
      assert.equal(settings.token, undefined);
      test.sink = sink;
      return {
        ready: () => true, present: () => [gm.discordId], join: async () => {},
        refresh: async create => { if (create) test.sent.push('panel'); },
        notify: async text => test.sent.push(text), leave: async () => {},
        changePause: async () => {}, destroy: async () => {}
      };
    }
  });
  return test;
}

test('Italian panel, operator/channel authorization and no tokens in status', async () => {
  const f = harness();
  const r = f.recorder;
  assert.equal(r.status().state, 'offline');
  await assert.rejects(r.start());
  for (const invalid of [{ members: [] }, { operators: [] }, { members: [gm, gm] }, { voiceId: 'text' }]) {
    await assert.rejects(r.connect({ ...config, ...invalid }));
  }
  await r.connect(config);
  const i = { guildId: config.guildId, user: { id: gm.discordId }, channelId: config.textId };
  assert.equal(permitted(config, i), true);
  assert.equal(permitted(config, { ...i, channelId: config.voiceId }), true);
  assert.equal(permitted(config, { ...i, user: { id: hero.discordId } }), false);
  assert.equal(permitted(config, { ...i, guildId: 'unrelated' }), false);
  assert.equal(permitted(config, { ...i, channelId: 'unrelated' }), false);
  assert.equal(slashCommand().name, 'sessione');
  assert.equal(slashCommand().options.length, 7);
  assert.match(JSON.stringify(panelPayload(config, r.status(), 'prefix:')), /consenso/);
  await r.panel();
  await r.notify('opt-in only');
  assert.deepEqual(f.sent, ['panel']);
  await r.disconnect();
  await r.connect({ ...config, notify: true });
  await r.notify('ok');
  assert.deepEqual(f.sent, ['panel', 'ok']);
  assert.ok(!JSON.stringify(f.updates).includes(token));
  await r.disconnect();
});

test('overlap, late join, pauses and notes keep one clock, including backup mix', async () => {
  const f = harness();
  const r = f.recorder;
  await r.connect(config);
  await r.start();
  await assert.rejects(r.start());
  await assert.rejects(r.disconnect());
  f.now = 20;
  f.sink.audio(gm, pcm(800));
  f.now = 1000;
  f.sink.audio(gm, pcm(1200));
  f.sink.audio(hero, pcm(-300));
  await r.note('Una pista');
  assert.deepEqual(r.recoveries(), []);
  await r.pause();
  f.now = 5000;
  f.sink.audio(hero, pcm(900));
  assert.equal(r.status().elapsed, 1);
  await r.resume();
  f.now = 5020;
  f.sink.audio(gm, pcm(50));
  f.now = 6000;
  await r.stop();
  const [delivered] = f.finished;
  assert.equal(delivered.duration, 2);
  assert.equal(delivered.tracks.length, 2);
  assert.equal(delivered.tracks[0].character, gm.character);
  assert.deepEqual(delivered.notes, [{ start: 1, text: 'Una pista' }]);
  const [first, second, mixed] = [...delivered.tracks.map(t => t.path), delivered.mixPath].map(file => readFileSync(file));
  for (const b of [first, second, mixed]) {
    assert.equal(b.length, 44 + 2 * rate * 2);
    assert.equal(b.readUInt32LE(40), b.length - 44);
    assert.equal(b.readUInt32LE(24), rate);
    assert.equal(b.readUInt16LE(22), 1);
  }
  assert.equal(ms(first, 5), 800);
  assert.equal(ms(second, 5), 0);
  assert.equal(ms(mixed, 990), 900);
  assert.equal(ms(mixed, 1010), 50);
  assert.equal(ms(mixed, 1100), 0);
  assert.equal(r.status().state, 'ready');
  assert.deepEqual(r.recoveries(), []);
  await assert.rejects(r.recover(delivered.id));
  assert.equal(f.finished.length, 1);
  assert.ok(!readFileSync(join(f.directory, delivered.id, 'recording.json'), 'utf8').includes(token));
  await r.disconnect();
});

test('real Opus decoder only accepts listed streams while recording', async () => {
  const streams = new Map();
  const receiver = { subscribe(id) {
    const stream = new PassThrough({ objectMode: true });
    streams.set(id, stream);
    return stream;
  } };
  const captured = [];
  let accept = false;
  const close = captureVoice(receiver, [gm], {
    audio: (member, bytes) => captured.push({ member, bytes }), warn: msg => assert.fail(msg)
  }, () => accept);
  const encoder = new OpusScript(rate, 1, OpusScript.Application.VOIP);
  const packet = encoder.encode(pcm(900), 320);
  encoder.delete();
  assert.deepEqual([...streams.keys()], [gm.discordId]);
  const stream = streams.get(gm.discordId);
  stream.write(packet);
  assert.equal(captured.length, 0);
  accept = true;
  stream.write(packet);
  assert.equal(captured[0].member.discordId, gm.discordId);
  assert.equal(captured[0].bytes.length, 640);
  assert.ok(captured[0].bytes.some(Boolean));
  close();
  await setImmediate();
  assert.equal(stream.destroyed, true);
});

test('interrupted recording recovers stale headers and regenerates a full mix', async () => {
  const f = harness();
  const cap = new Capture(f.directory, config.campaignId, { clock: () => f.now });
  f.now = 20;
  cap.append(gm, pcm(200));
  f.now = 2000;
  cap.checkpoint();
  f.now = 2050;
  cap.append(hero, pcm(350));
  cap.close(); // Simulate exit after a partial checkpoint and before the WAV header refresh.
  const [entry] = f.recorder.recoveries();
  assert.equal(entry.id, cap.meta.id);
  assert.equal(entry.speakers, 2);
  await assert.rejects(f.recorder.recover('../wrong'));
  await f.recorder.recover(entry.id);
  const [res] = f.finished;
  const mix = readFileSync(res.mixPath);
  assert.equal(ms(mix, 2040), 350);
  assert.equal(ms(mix, 10), 200);
  assert.equal(res.duration, 2.05);
  assert.ok(res.tracks.every(t => statSync(t.path).size === mix.length));
  assert.deepEqual(f.recorder.recoveries(), []);
  assert.equal(readdirSync(cap.dir).length, 4);
});

test('abort on voice loss and retry host failures without double submission', async () => {
  let accepted = false;
  const f = harness(async () => { if (!accepted) throw new Error('test'); });
  const r = f.recorder;
  await r.connect(config);
  await r.start();
  f.now = 20;
  f.sink.audio(hero, pcm(57));
  f.sink.interrupted();
  await setImmediate();
  assert.equal(r.status().state, 'error');
  const [entry] = r.recoveries();
  await assert.rejects(r.recover(entry.id), /Consegna interrotta/);
  accepted = true;
  await r.recover(entry.id);
  await assert.rejects(r.recover(entry.id));
  await r.disconnect();
});

test('empty captures never trigger AI or transcriptions', async () => {
  const f = harness();
  const r = f.recorder;
  await r.connect(config);
  await r.start();
  await assert.rejects(r.stop(), /Nessuna voce/);
  assert.equal(f.finished.length, 0);
  assert.deepEqual(r.recoveries(), []);
  await r.disconnect();
});
