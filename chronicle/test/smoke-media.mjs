// node chronicle/test/smoke-media.mjs path/to/short-speech.wav [other-track.wav]
import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { serve } from '../server.mjs';
import { available } from '../semantic/index.mjs';

const paths = process.argv.slice(2);
if (!paths.length) throw Error('Indica il percorso di un breve file audio o video con parlato.');
assert.ok(available(), 'Installa il modello semantico prima di questa prova integrata.');
const directory = await mkdtemp(join(tmpdir(), 'khuzoe-smoke-media-'));
const external = () => assert.fail('Servizio esterno inatteso');
const services = {analyze:external, publish:external, sync:external, fetchProfiles:external};
let app;
try {
  app = await serve({directory, port:0, services});
  const {origin, hash} = new URL(app.url);
  const headers = { origin, authorization:'Bearer ' + hash.slice(1) };
  const campaignId = app.engine.config.campaigns.find(c => app.engine.db(c.id).catalog().length)?.id;
  assert.ok(campaignId, 'Serve una campagna con contenuto locale per la prova di memoria.');
  async function post(url, data, extra = {}) {
    const raw = url === '/upload';
    const r = await fetch(origin + url, {
      method:'POST', headers:{...headers, 'content-type':raw?'application/octet-stream':'application/json', ...extra},
      body:raw ? data : JSON.stringify({campaignId, ...data}), duplex:'half'
    });
    if (!r.ok) throw Error(url + ' ' + r.status + ' ' + await r.text());
    if (url !== '/voice') return r.json();
    assert.equal(r.headers.get('content-type'), 'audio/wav');
    return Buffer.from(await r.arrayBuffer());
  }
  async function ingest() {
    const files = [];
    for (const [i,path] of paths.entries()) {
      const {key} = await post('/upload',createReadStream(path),{
        'x-campaign':campaignId,'x-ext':extname(path).toLowerCase()
      });
      files.push({key, character:paths.length > 1 ? 'Voce '+(i+1) : '', offset: i * 1200});
    }
    return post('/api',{action:'ingest',files});
  }
  const {id,duplicate} = await ingest();
  assert.equal(duplicate,false);
  await app.engine.queue;
  const job = await post('/api',{action:'detail',id});
  assert.equal(job.state,'transcript',job.message);
  assert.ok(job.segments.length > 0);
  assert.ok(job.segments.every((s,i,a) => s.text.trim() && (!i || s.start >= a[i-1].start)));
  if (paths.length > 1) assert.equal(new Set(job.segments.map(s => s.speaker)).size,paths.length);
  console.log('Tracce',paths.length,'· segmenti',job.segments.length);
  const context = await post('/api',{action:'context',id});
  assert.ok(context.riferimenti?.length);
  assert.ok((await stat(join(app.engine.db(campaignId).path,'semantic.sqlite'))).size > 0);
  console.log('Riferimenti locali',context.riferimenti.length);
  let index = 0;
  if (paths.length > 1) {
    index = job.segments.findIndex(s=>s.trackIndex === 1);
    assert.ok(index >= 0);
    const edited = await post('/api',{action:'transcript',id,
      edits:[{index,text:job.segments[index].text,speaker:'Voce corretta'}]});
    assert.equal(edited.segments[index].trackIndex, 1);
    assert.equal(edited.segments[index].speaker,'Voce corretta');
  }
  const clip = await post('/voice',{id,index});
  assert.equal(clip.toString('ascii',0,4),'RIFF');
  assert.equal(clip.readUInt32LE(4),clip.length-8);
  assert.ok(clip.length>100);
  console.log('Anteprima WAV di',clip.length,'byte');
  assert.deepEqual(await ingest(),{id,duplicate:true});
  console.log('Importazione duplicata riconosciuta.');
} finally {
  await app?.close();
  await rm(directory,{force:true,recursive:true,maxRetries:3});
}
