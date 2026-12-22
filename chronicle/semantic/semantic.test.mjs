import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { available, semanticSearch } from './index.mjs';

const docs = [
  {name:'La locanda', text:'Il cuoco decide di preparare una torta alla frutta per il pranzo.'},
  {name:'Il barone', text:'La figlia del mercante è tenuta in ostaggio nel castello.'}
];

test('Nessuna inferenza per richieste vuote o annullate', async () => {
  assert.deepEqual(await semanticSearch({query:'',docs}), []);
  await assert.rejects(semanticSearch({query:'Ciao',docs,signal:AbortSignal.abort()}), { name: 'AbortError' });
  if (!available()) assert.deepEqual(await semanticSearch({query:'Ciao',docs}), []);
});

test('Ricerca multilingue offline e riuso della cache', {skip:!available()}, async t => {
  const directory = await mkdtemp(join(tmpdir(),'khuzoe-semantic-'));
  t.after(() => rm(directory, {recursive:true,force:true}));
  const request = {directory,docs,query:'Who kidnapped the daughter and held her prisoner?',limit:1};
  const first = await semanticSearch(request);
  assert.equal(first.length,1);
  assert.equal(first[0],docs[1]);
  const cache = join(directory,'semantic.sqlite');
  const before = await stat(cache);
  assert.ok(before.size > 0);
  assert.equal((await semanticSearch({...request,query:'Un dessert con le mele'}))[0],docs[0]);
  assert.equal((await stat(cache)).mtimeMs, before.mtimeMs);
});
