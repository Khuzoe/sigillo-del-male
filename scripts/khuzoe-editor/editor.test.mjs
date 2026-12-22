import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountEditor } from '../../assets/js/shared/khuzoe-blocks/editor/editor.mjs';
import { envelope,makeRequest,previewFor,checkPortable } from '../../assets/js/shared/khuzoe-blocks/editor/astra-contract.mjs';
import { draftStore } from '../../assets/js/shared/khuzoe-blocks/editor/drafts.mjs';
import { createLibrary } from '../../assets/js/shared/khuzoe-blocks/simulator/library.mjs';
import { createSimulator, scenario } from '../../assets/js/shared/khuzoe-blocks/simulator/session.mjs';

const load = name => JSON.parse(readFileSync(new URL('../../output/khuzoe-blocks/0.56.2/'+name+'.json',import.meta.url)));
const manifest = load('manifest');
const archive = {
  library:createLibrary({manifest,directory:load('directory')}),
  rules:new Map(manifest.rules.map(r => [r.id,r])),
  events:[...new Set(manifest.rules.map(r => r.on))]
};

class Element {
  children = [];
  dataset = {};
  value = '';
  classList = {add(){},remove(){},toggle(){}};
  isConnected = true;
  constructor(tag) { this.tag = tag; }
  append(...nodes) { this.children.push(...nodes); }
  prepend(...nodes) { this.children.unshift(...nodes); }
  add(option) { this.append(option); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute() {}
  addEventListener(type,fn) { this['on'+type] = fn; }
  click() {
    assert.ok(!this.disabled,this.title ?? this.tag);
    this.onclick({target:this,preventDefault(){},stopPropagation(){}});
  }
  showModal() { this.open = true; }
  close() { this.open = false; }
  focus() {}
  *all() {
    yield this;
    for (const n of this.children) if (n instanceof Element) yield* n.all();
  }
  querySelector(tag) { return [...this.all()].find(el => el.tag === tag); }
}
globalThis.document = {createElement:tag => new Element(tag),createElementNS:(_,tag) => new Element(tag)};
globalThis.Option = class extends Element {
  constructor(label,value) { super('option'); this.textContent = label; this.value = value; }
};
class Storage extends Map {
  get length() { return this.size; }
  key(i) { return [...this.keys()][i]; }
  getItem(k) { return this.get(k) ?? null; }
  setItem(k,v) {
    if (this.full) throw Error('Spazio esaurito');
    this.set(k,String(v));
  }
}
async function mount(storage = new Storage(),app) {
  globalThis.localStorage = storage;
  const elements = new Map(), errors = [], trials = [];
  const $ = id => {
    if (!elements.has(id)) elements.set(id,new Element(id));
    return elements.get(id);
  };
  $('dialog').append(new Element('h2'),$('dialog-body'));
  $('title').append(new Element('span'));
  const api = await mountEditor({
    root:new Element('div'),$,scope:{signal:new AbortController().signal,listen(){}},
    campaign:'locale',loadArchive:async () => archive,app,
    notice:(text,error) => {if (error) errors.push(text);},simulate:plan => trials.push(plan)
  });
  assert.deepEqual(errors,[]);
  return {api,$,storage,store:draftStore(storage,'locale'),trials,errors};
}

test('la copia iniziale apre il programma con i dati di esempio e lo simula senza creare bozze',async () => {
  const {$,trials,store} = await mount();
  assert.equal($('rule').value,'recipe.medic');
  assert.equal(Number($('count').textContent),439);
  $('test').click();
  const [plan] = trials;
  assert.equal(plan.id,'recipe.medic');
  assert.equal((await createSimulator(plan.draft).run(plan,{mode:'auto'})).value,true);
  assert.equal(store.list().length,0);
});

test('Gioco permette di scegliere un evento e cercare una cura senza mostrare codici o alterare la bozza',async () => {
  const {$,store} = await mount();
  assert.equal($('choices').querySelector('code'),undefined);
  assert.doesNotMatch($('rule').children[0].textContent,/recipe\.medic/);
  $('new').click();
  const box = $('dialog-body');
  const name = box.querySelector('input');
  name.value = 'Pugno dei venti';
  name.oninput();
  const trigger = box.querySelector('select');
  assert.ok(trigger.children.some(option => option.value === 'attack.hit' && option.textContent.includes('attacco')));
  assert.equal(box.querySelector('details').open,false);
  trigger.value = 'attack.hit';
  trigger.onchange();
  box.querySelector('button').click();
  const {project} = store.latest();
  assert.equal(project.entry,'custom.pugno-dei-venti');
  assert.equal(project.manifest.rules[0].on,'attack.hit');
  $('query').value = 'cura';
  $('query').oninput();
  $('choices').querySelector('button').click();
  const saved = store.latest();
  assert.equal(saved.project.manifest.rules[0].steps[0].op,'hp.give');
  $('advanced').click();
  assert.equal($('choices').querySelector('code').textContent,'hp.give');
  $('simple').click();
  assert.equal($('choices').querySelector('code'),undefined);
  assert.deepEqual(store.latest(),saved);
});

test('i passaggi frequenti partono da dati consentiti, la cura usa il tiro che la precede',async () => {
  const {$,api,store,errors} = await mount();
  $('new').click();
  const name = $('dialog-body').querySelector('input');
  name.value = 'Cura con tiro';
  name.oninput();
  $('dialog-body').querySelector('button').click();
  for (const id of ['damage.apply','attack.roll','save.roll','counter.streak','effect.apply','number.request',
    'reaction.offer','choice.confirm','token.within','movement.push','resource.pay','guard']) {
    api.insert(id);
    assert.deepEqual(errors,[],id);
    assert.equal($('test').disabled,false,id);
    $('undo').click();
  }
  api.insert('dice.roll');
  api.insert('hp.give');
  const [dice,hp] = store.latest().project.manifest.rules[0].steps;
  assert.deepEqual(hp.args,{amount:{$ref:dice.as},type:'healing',self:false});
  assert.equal($('test').disabled,false);
});

test('in Avanzate si può scegliere un codice personalizzato e mantenerlo cambiando nome',async () => {
  const {$,store} = await mount();
  $('advanced').click();
  $('new').click();
  assert.equal($('dialog-body').querySelector('details').open,true);
  const [name,id] = [...$('dialog-body').all()].filter(el => el.tag === 'input');
  id.value = 'custom.speciale';
  id.oninput();
  name.value = 'Nome cambiato';
  name.oninput();
  $('dialog-body').querySelector('button').click();
  assert.equal(store.latest().project.entry,'custom.speciale');
});

test('nuovo evento, azione da palette, risultato, cronologia e riapertura con le risposte della prova',async () => {
  const {$,api,storage,store,trials,errors} = await mount();
  $('advanced').click();
  $('new').click();
  const [name,id,on] = [...$('dialog-body').all()].filter(el => el.tag === 'input');
  name.value = 'Danno locale';
  name.oninput();
  assert.equal(id.value,'custom.danno-locale');
  on.value = 'damage.before';
  $('dialog-body').querySelector('button').click();
  assert.equal($('dialog').open,false,$('error').textContent);
  assert.equal($('test').disabled,true);
  assert.equal(store.latest().project.manifest.rules[0].on,'damage.before');

  $('query').value = 'dice.roll';
  $('query').oninput();
  $('choices').querySelector('button').click();
  api.insert('return');
  const steps = () => store.latest().project.manifest.rules[0].steps;
  assert.deepEqual(steps().map(s => s.op),['dice.roll','return']);
  assert.equal(steps()[1].args.value.$ref,steps()[0].as);
  $('undo').click();
  assert.equal(steps().length,1);
  $('redo').click();
  assert.equal(steps().length,2);
  $('test').click();
  const [plan] = trials;
  assert.equal(plan.id,id.value);
  const result = await createSimulator(plan.draft).run(plan,{mode:'guided',decide:q => {
    assert.equal(q.op,'dice.roll');
    return 5;
  }});
  assert.equal(result.value,5);
  await api.openScenario(scenario({...plan,replies:{'dice.roll':[3]}}));
  assert.deepEqual(errors,[]);
  assert.equal(store.list().length,1);
  assert.equal(draftStore(storage,'altra campagna').list().length,0);

  const again = await mount(storage);
  assert.equal(again.$('rule').value,id.value);
  again.$('test').click();
  const [saved] = again.trials;
  assert.equal((await createSimulator(saved.draft).run(saved,{mode:'auto'})).value,3);
});

test('se il salvataggio fallisce, aprire uno scenario esterno non sovrascrive il lavoro corrente',async () => {
  const {$,api,storage,store,errors} = await mount();
  storage.full = true;
  $('save').click();
  assert.equal(api.unsaved(),true);
  assert.match(errors[0],/Spazio esaurito/);
  const other = scenario({id:'gear.flash'});
  await assert.rejects(api.openScenario(other),/Esporta/);
  assert.equal($('rule').value,'recipe.medic');
  storage.full = false;
  await api.openScenario(other);
  assert.equal(api.unsaved(),false);
  assert.equal(store.latest().project.entry,'recipe.medic');
  assert.equal($('rule').value,'gear.flash');
});

test('due schede modificano la stessa bozza e salvano revisioni distinte',async () => {
  const a = await mount();
  a.$('save').click();
  const b = await mount(a.storage);
  a.api.insert('return');
  const first = a.store.latest();
  b.api.insert('dice.roll');
  const second = b.store.latest();
  assert.equal(a.store.list().length,2);
  assert.notEqual(first.id,second.id);
  assert.deepEqual(a.store.load(first.id),first);
  assert.notDeepEqual(first.project,second.project);
});

const answerFor = (rule,trial=null) => ({
  status:'proposal',title:'Guarigione',summary:'Cura un alleato.',notes:[],rules:[rule],trial
});
const example = {id:'custom.cura',on:'use',steps:[
  {op:'dice.roll',args:{formula:'2d8+3'},as:'hp'},
  {op:'hp.give',args:{type:'healing',amount:{$ref:'hp'}}},
  {op:'return',args:{value:{$ref:'hp'}}}
]};

async function assistant(t,respond) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url,options) => {
    assert.equal(url,'https://wiki.test/api/ai/automations?campaign=test');
    assert.equal(options.headers.Authorization,'Bearer mock');
    const req = JSON.parse(options.body);
    calls.push(req);
    const answer = await respond(req,calls.length);
    return Response.json({ok:true,...envelope(answer)});
  };
  t.after(() => { globalThis.fetch = original; });
  const result = await mount(undefined,{auth:{getToken:() => 'mock'},urls:{api:path => 'https://wiki.test/'+path+'?campaign=test'}});
  const {$} = result;
  $('astra').click();
  const submit = text => {
    $('astra-text').value = text;
    $('astra-text').oninput();
    assert.equal($('astra-send').disabled,false);
    return $('astra-send').onclick();
  };
  return {...result,submit,calls};
}

test('Astra crea, chiarisce, prova e perfeziona una proposta prima di salvarla separatamente',async t => {
  const {$,submit,calls,api,trials,store} = await assistant(t,(request,n) => {
    if (n === 1) return {status:'question',title:'',summary:'Quanti dadi?',notes:[],rules:[],trial:null};
    const rule = structuredClone(example);
    if (n === 3) rule.steps[0].args.formula = '2d8+5';
    return answerFor(rule,{input:{},replies:{'dice.roll':[12]}});
  });
  $('astra-text').value = 'Crea una cura';
  $('astra-edit').click();
  assert.equal($('astra-text').value,'');
  $('astra-create').click();
  assert.equal($('astra-text').value,'Crea una cura');
  await submit('Crea una cura');
  assert.equal($('astra-apply').hidden,true);
  await submit('2d8 + 3');
  assert.equal(calls[1].previous.status,'question');
  assert.equal(calls[1].rule,null);
  assert.equal(calls[1].selected,-1);
  assert.equal($('astra-try').hidden,false,$('astra-status').textContent);
  $('astra-try').click();
  assert.equal(store.list().length,0);
  assert.equal($('rule').value,'recipe.medic');
  assert.equal((await createSimulator(trials[0].draft).run(trials[0],{mode:'auto'})).value,12);
  await api.openScenario(trials[0]);
  assert.equal($('assistant').open,true);
  assert.equal($('rule').value,'recipe.medic');
  await submit('Alza il bonus da tre a cinque');
  assert.deepEqual(calls[2].previous.rules[0],example);
  $('astra-apply').click();
  assert.equal($('rule').value,'custom.cura');
  assert.equal(store.latest().project.manifest.rules[0].steps[0].args.formula,'2d8+5');
  assert.equal(store.list().length,1);
});

test('il menu Apri mostra il pugno come esempio indipendente dall’archivio e dalle bozze',async () => {
  const {$,trials,store} = await mount();
  $('open').click();
  const box = $('dialog-body');
  const filter = box.querySelector('input');
  filter.value = 'pugno';
  filter.oninput();
  const item = [...box.all()].find(e => e.tag === 'button' && e.querySelector('strong')?.textContent.includes('Pugno'));
  item.click();
  assert.equal($('rule').value,'esempio.pugno');
  $('test').click();
  assert.equal(store.list().length,0);
  const result = await createSimulator(trials[0].draft).run(trials[0],{mode:'auto'});
  assert.equal(result.value.benedizione,true);
});

test('il client respinge un limite senza verifica completa e mantiene la richiesta',async t => {
  const answer = {status:'unsupported',title:'',summary:'Non disponibile',rules:[],trial:null,notes:[]};
  const {$,submit,store} = await assistant(t,() => answer);
  await submit('Prepara una sequenza');
  assert.match($('astra-status').textContent,/Verifica del catalogo incompleta/);
  assert.equal($('astra-text').value,'Prepara una sequenza');
  assert.equal($('astra-apply').hidden,true);
  assert.equal(store.list().length,0);
});

test('Astra modifica il programma attivo in un unico passaggio annullabile e preserva i dati di prova',async t => {
  const {$,submit,store,calls,trials} = await assistant(t,({rule}) => {
    rule.steps[1].args.sides = 10;
    return answerFor(rule,{input:{},replies:{'target.read':[6],'dice.roll':[16]}});
  });
  $('astra-edit').click();
  await submit('Modifica il dado in 1d10');
  assert.doesNotMatch($('astra-target').textContent,/recipe\.medic|dice\.roll/);
  assert.equal($('astra-result').querySelector('pre'),undefined);
  assert.match([...$('astra-result').all()].map(el => el.textContent).join(' '),/1d10/);
  assert.equal(calls[0].selected,1);
  assert.equal(calls[0].rule.id,'recipe.medic');
  assert(!('trial' in calls[0]));
  assert(!('project' in calls[0]));
  assert.equal(store.list().length,0);
  assert.equal($('astra-apply').hidden,false,$('astra-status').textContent);
  $('astra-try').click();
  assert.equal(trials[0].replies['dice.roll'][0],16);
  $('astra').click();
  $('astra-apply').click();
  const latest = () => store.latest().project;
  assert.equal(latest().title,'Healer');
  assert.equal(latest().manifest.rules[0].steps[1].args.sides,10);
  assert.equal(latest().trial.replies['dice.roll'][0],13);
  $('undo').click();
  assert.equal(latest().manifest.rules[0].steps[1].args.sides,6);
  $('redo').click();
  assert.equal(latest().manifest.rules[0].steps[1].args.sides,10);
  assert.equal(archive.rules.get('recipe.medic').steps[1].args.sides,6);
});

test('Astra respinge protocolli errati, operazioni estranee, ID sostituiti e anteprime obsolete',async t => {
  const source = structuredClone(archive.rules.get('recipe.medic'));
  const r = makeRequest({mode:'edit',rule:source,instruction:'Aggiungi cura'});
  assert.throws(() => checkPortable(answerFor(example),r),/conserva/);
  const a = answerFor(source);
  assert.throws(() => previewFor({...envelope(a),sdk:'old'},r),/incompatibili/);
  const invalid = {...source,steps:[{op:'script.execute',args:{}}]};
  assert.throws(() => checkPortable(answerFor(invalid),r));
  assert.throws(() => checkPortable({...a,rules:[source,example]},r),/scollegato/);
  assert.throws(() => checkPortable({...a,trial:{input:JSON.parse('{"__proto__":"x"}')}},r));
  assert.throws(() => checkPortable(answerFor({...source,steps:[{op:'return',args:{value:{$ref:'missing'}}}]}),r));
  const {$,submit,api,store} = await assistant(t,() => answerFor(example));
  await submit('Crea cura');
  $('astra-close').click();
  api.insert('dice.roll');
  const snapshot = store.latest();
  $('astra').click();
  assert.equal($('astra-apply').disabled,true);
  $('astra-apply').onclick();
  assert.deepEqual(store.latest(),snapshot);
});

test('chiudere Astra scarta anche una risposta tardiva e non invia la richiesta due volte',async t => {
  const started = Promise.withResolvers(), delayed = Promise.withResolvers();
  const {$,submit,store,calls} = await assistant(t,() => { started.resolve(); return delayed.promise; });
  const sent = submit('Una cura');
  await started.promise;
  await $('astra-send').onclick();
  $('astra-close').click();
  delayed.resolve(answerFor(example));
  await sent;
  assert.equal(calls.length,1);
  assert.equal(store.list().length,0);
  assert.equal($('astra-apply').hidden,true);
});

test('tutti i programmi SDK si possono inviare singolarmente senza includere la scheda o la bozza',() => {
  for (const rule of archive.rules.values()) {
    const data = makeRequest({mode:'edit',instruction:'Aumenta la distanza',rule});
    assert.equal(data.rule,rule);
  }
});
