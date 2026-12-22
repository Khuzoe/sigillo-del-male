import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { once, EventEmitter } from 'node:events';
import { bundle, dir, sdk } from './bundle.mjs';

// Prova dei collegamenti fra interfaccia e worker senza browser né servizi.
// Il DOM minimo riproduce i soli controlli usati dalla pagina, non il layout.
const markup = readFileSync(resolve(dir,'page.html'),'utf8');
const ids = new Map();
class Element {
  children = [];
  dataset = {};
  value = '';
  classList = {toggle() {}};
  constructor(tag) { this.tag = tag; }
  set id(id) { ids.set(id,this); }
  set textContent(value) { this.children = [{textContent:String(value)}]; }
  get textContent() { return this.children.map(child => child.textContent).join(''); }
  get lastChild() { return this.children.at(-1); }
  get childElementCount() { return this.children.length; }
  get valueAsNumber() { return Number(this.value); }
  append(...nodes) { this.children.push(...nodes); }
  prepend(...nodes) { this.children.unshift(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute() {}
  remove() {}
  add(node) { this.append(node); }
  checkValidity() { return true; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  *elements() {
    for (const child of this.children) if (child instanceof Element) {
      yield child;
      yield* child.elements();
    }
  }
  querySelectorAll(selector) {
    return [...this.elements()].filter(el => selector.split(',').some(s =>
      s === el.tag || (s === '[data-key]' && el.dataset.key) || (s === '[data-json]' && el.dataset.json)));
  }
}
const el = id => ids.get(id);
const document = {
  getElementById:el, addEventListener() {}, querySelectorAll:() => [],
  querySelector:() => new Element('main'), createElement:tag => new Element(tag),
  createElementNS:(_,tag) => new Element(tag)
};
const events = new EventEmitter();
const worker = { postMessage(data) {
  queueMicrotask(() => {
    target.onmessage({data:structuredClone(data)});
    events.emit(data.type,data);
  });
}};
let target;
class DemoWorker {
  constructor() { target = this; }
  postMessage(data) { queueMicrotask(() => worker.onmessage({data:structuredClone(data)})); }
  terminate() {}
}
const wait = type => once(events,type,{signal:AbortSignal.timeout(10000)});
const moduleURL = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const click = (id,name) => {
  const b = el(id).querySelectorAll('button').find(b => b.textContent.includes(name));
  assert(b,'Comando assente · ' + name);
  assert(!b.disabled);
  b.onclick();
};
async function loadPage(embedded = false) {
  ids.clear();
  for (const [,tag,id] of markup.matchAll(/<(\w+) [^>]*?\bid="([^"]+)"/g)) new Element(tag).id = id;
  Object.assign(globalThis,{document,Worker:DemoWorker,self:worker,matchMedia:() => ({matches:false}),
    Option:class extends Element {constructor(v){super('option');this.textContent = v;}}});
  const suffix = embedded ? '#wiki' : '#standalone';
  const messages = [];
  const origin = 'https://wiki.example.test';
  const parent = { location:{origin}, postMessage(message,destination) {
    assert.equal(destination,origin);
    messages.push(structuredClone(message));
  }};
  let onMessage;
  document.body = {classList:{add(key){this.active = key;}}};
  globalThis.window = {parent,addEventListener(key,fn) {
    if (key === 'message') onMessage = fn;
  }};
  globalThis.location = embedded ? new URL(origin + '/sigillo-del-male/assets/khuzoe-blocks/0.56.2/simulatore.html?wiki=1') : new URL('file:///simulatore.html?wiki=1');
  const code = await bundle('worker.mjs',{trace:true});
  await import(moduleURL(code) + suffix);
  el('runner').textContent = code;
  const load = name => JSON.parse(readFileSync(resolve(sdk,name + '.json')));
  el('payload').textContent = JSON.stringify({manifest:load('manifest'),directory:load('directory')});
  el('mode').value = 'guided';
  el('run').textContent = 'Caricamento…';
  const initialized = wait('ready');
  await import(moduleURL(await bundle('app.mjs')) + suffix);
  await initialized;
  return {messages,onMessage,origin,parent};
}
test('pagina locale, scelte guidate, ripetizione, ricerca, bozza e interruzione', async () => {
  const {messages,onMessage} = await loadPage();
  assert.equal(onMessage,undefined);
  assert.deepEqual(messages,[]);
  assert.equal(el('run').disabled,false);
  assert.equal(el('title').textContent,'Flash of Genius');
  assert.equal(el('results').children.length,14);
  assert.equal(el('tactics').hidden,false);
  assert.match(el('mapTargets').textContent,/Theldarion10 piedi/);
  assert.doesNotMatch(el('inspector').textContent,/Verifica la distanza/);
  async function action(type,fn) {
    const next = wait(type);
    fn();
    return (await next)[0];
  }
  const offer = await action('prompt',() => el('run').onclick());
  assert.equal(offer.question.op,'reaction.offer');
  const end = await action('end',() => click('inspector','Accetta'));
  assert.equal(end.report.value,true);
  assert.match(el('inspector').textContent,/\+4 al tiro/);
  const replay = await action('end',() => click('inspector','Ripeti'));
  assert.equal(replay.report.value,true);
  el('query').value = 'heat metal';
  el('query').oninput();
  click('results','Heat Metal');
  assert.equal(el('title').textContent,'Heat Metal');
  await action('prompt',() => el('run').onclick());
  await action('prompt',() => click('inspector','Provo a trattenerlo'));
  await action('end',() => click('inspector','Fallito'));
  assert.match(el('flow').textContent,/salvezza/i);
  assert.doesNotMatch(el('flow').textContent,/save\.roll|\$ref|\$calc/);
  el('logic').checked = true;
  el('logic').onchange();
  assert.match(el('flow').textContent,/save\.roll/);
  el('custom').onclick();
  el('save').onclick();
  assert.equal(el('title').textContent,'prova');
  const dice = await action('prompt',() => el('run').onclick());
  assert.equal(dice.question.op,'dice.roll');
  const stopped = await action('end',() => el('stop').onclick());
  assert.equal(stopped.report.status,'stopped');
  assert.equal(el('run').disabled,false);
  assert(el('notice').hidden);
});

test('il collegamento alla wiki rispetta origine, mittente, stato di esecuzione e dati della bozza', async () => {
  const {messages,onMessage,origin,parent} = await loadPage(true);
  assert.equal(document.body.classList.active,'in-wiki');
  assert.equal(el('localCatalog').hidden,true);
  assert.equal(el('openEditor').hidden,false);
  assert.deepEqual(messages,[{type:'khuzoe:sim-ready'}]);
  function fromPage(data) { onMessage({data,origin,source:parent}); }
  const lookup = {type:'khuzoe:lookup',op:'reaction.offer'};
  onMessage({data:lookup,source:{},origin});
  onMessage({data:lookup,source:parent,origin:'http://localhost:1234'});
  assert.equal(el('query').value,'');
  fromPage(lookup);
  assert.equal(el('query').value,'reaction.offer');
  assert.equal(el('title').textContent,'Flash of Genius');
  const input = el('controls').querySelectorAll('[data-key]').find(el => el.dataset.key === 'modifier');
  input.value = '7';
  el('openEditor').onclick();
  const opened = messages.at(-1);
  assert.equal(opened.type,'khuzoe:open-editor');
  assert.equal(opened.id,'gear.flash');
  assert.equal(opened.scenario.input.modifier,7);
  assert.deepEqual(opened.scenario.replies['reaction.offer'],[true]);
  const load = {type:'khuzoe:simulate',title:'Prova locale',scenario:{...opened.scenario,id:'demo',input:{},replies:{},draft:{
    version:1,rules:[{id:'demo',on:'use',steps:[{op:'dice.roll',args:{formula:'1d8'},as:'die'},{op:'return',args:{value:{$ref:'die'}}}]}]
  }}};
  fromPage({...load,scenario:{...load.scenario,sdk:'0.0.0'}});
  assert.equal(messages.at(-1).type,'khuzoe:sim-error');
  assert.equal(el('title').textContent,'Flash of Genius');
  fromPage(load);
  assert.deepEqual(messages.at(-1),{type:'khuzoe:sim-loaded',id:'demo'});
  assert.equal(el('title').textContent,'Prova locale');
  assert(!el('run').disabled && !el('run').hidden);
  el('openEditor').onclick();
  assert.deepEqual(messages.at(-1).scenario,load.scenario);
  assert.equal(messages.at(-1).title,load.title);
  const prompt = wait('prompt');
  el('run').onclick();
  await prompt;
  assert(el('openEditor').disabled);
  assert.deepEqual(messages.at(-1),{type:'khuzoe:busy',busy:true});
  fromPage(lookup);
  assert.equal(messages.at(-1).type,'khuzoe:sim-error');
  assert.equal(el('title').textContent,'Prova locale');
  const end = wait('end');
  el('stop').onclick();
  await end;
  assert.equal(el('openEditor').disabled,false);
  assert.deepEqual(messages.at(-1),{type:'khuzoe:busy',busy:false});
  fromPage({type:'khuzoe:lookup',op:'guard'});
  assert.equal(el('query').value,'guard');
  assert(el('results').children.length > 0);
  fromPage({type:'khuzoe:lookup',op:'counter.streak'});
  assert.match(el('title').textContent,/Pugno/);
  el('classicView').onclick();
  el('mode').value = 'auto';
  for (const [index,expected] of [[1,true],[0,false],[2,false],[3,false],[4,false],[1,true]]) {
    const field = el('controls').querySelectorAll('select')[0];
    field.value = String(index);
    field.onchange();
    const end = wait('end');
    el('run').onclick();
    const [{report}] = await end;
    assert.equal(report.status,'done',report.error);
    assert.equal(report.value.benedizione,expected);
    assert(!Object.hasOwn(report.answers.replies,'counter.streak'));
  }
  const repeated = wait('end');
  click('inspector','Ripeti');
  assert.equal((await repeated)[0].report.value.benedizione,true);
  assert.match(el('scene').textContent,/18 danni/);
  assert.match(el('scene').textContent,/Prono/);
  const back = el('scene').querySelectorAll('button')[0];
  back.onclick();
  assert.doesNotMatch(el('scene').textContent,/1d4/);
  assert.match(el('scene').textContent,/Prono/);
  el('mode').value = 'guided';
  const attack = wait('prompt');
  el('run').onclick();
  assert.equal((await attack)[0].question.op,'attack.roll');
  const damage = wait('prompt');
  click('inspector','Critico');
  assert.equal((await damage)[0].question.args.count,4);
  const save = wait('prompt');
  click('inspector','Conferma');
  assert.equal((await save)[0].question.op,'save.roll');
  const resolved = wait('end');
  click('inspector','Superato');
  assert.equal((await resolved)[0].report.status,'done');
  assert.doesNotMatch(el('scene').textContent,/Prono/);
  assert.match(el('scene').textContent,/1d4/);
});
