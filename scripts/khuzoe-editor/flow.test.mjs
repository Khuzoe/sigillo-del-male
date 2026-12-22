import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderFlow } from '../../assets/js/shared/khuzoe-blocks/editor/flow.mjs';
import { localExamples } from '../../assets/js/shared/khuzoe-blocks/local-examples.mjs';

const manifest = JSON.parse(readFileSync(new URL('../../output/khuzoe-blocks/0.56.2/manifest.json',import.meta.url)));
const flash = manifest.rules.find(row => row.id === 'gear.flash');
const punch = localExamples.find(p => p.entry === 'esempio.pugno').manifest.rules[0];

class Element {
  children = [];
  dataset = {};
  attrs = {};
  listeners = {};
  constructor(tag) { this.tag = tag; }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(name,value) { this.attrs[name] = value; }
  addEventListener(type,fn) { this.listeners[type] = fn; }
  fire(type,details = {}) {
    this.listeners[type]({target:this, preventDefault() {}, ...details});
  }
  getBoundingClientRect() { return {top:10,height:100}; }
  *all() {
    yield this;
    for (const child of this.children) yield* child.all();
  }
  byClass(key) { return [...this.all()].filter(node => node.className === 'kf-' + key); }
  text() { return [...this.all()].map(n => n.textContent).filter(Boolean).join(' '); }
}
globalThis.document = {
  createElement:tag => new Element(tag), createElementNS:(_,tag) => new Element(tag)
};
function display(rule,options = {}) {
  const actions = [];
  const root = renderFlow({rule,onAction:(...args) => actions.push(args),...options});
  return {root,actions,cards:root.byClass('card'),slots:root.byClass('gap')};
}
function transfer(options = {}) {
  const data = new Map(Object.entries(options));
  return {
    get types() { return [...data.keys()]; },
    setData(key,value) { data.set(key,value); },
    getData(key) { return data.get(key) ?? ''; }
  };
}

test('schede, collegamenti ai risultati, uscite e messaggi di convalida', () => {
  const {root,cards,actions,slots} = display(flash,{selected:1,advanced:true,errors:[
    {index:2,message:'Controlla il riferimento.'},{index:-1,message:'Manca il titolo.'}
  ]});
  assert.equal(cards.length,flash.steps.length);
  assert.equal(cards[1].dataset.selected,'true');
  assert.match(cards[1].text(),/30 piedi/);
  assert.match(cards[2].text(),/#2 near/);
  assert.match(cards[2].text(),/No · Termina/);
  assert.equal(cards[2].dataset.error,'true');
  assert.match(cards[2].text(),/Controlla il riferimento/);
  assert.match(root.text(),/Manca il titolo/);
  assert.equal(slots.length,cards.length+1);
  root.byClass('event')[0].fire('click');
  cards[0].byClass('select')[0].fire('click');
  slots[1].byClass('insert')[0].fire('click');
  const tools = cards[1].byClass('tool');
  assert(tools.every(tool => tool.attrs['aria-label']));
  for (const tool of tools) tool.fire('click');
  assert.deepEqual(actions,[['event'],['select',{index:0}],['insert',{index:1}],
    ['up',{index:1}],['down',{index:1}],['duplicate',{index:1}],['remove',{index:1}]]);
  assert(cards[0].byClass('tool')[0].disabled);
  assert(cards.at(-1).byClass('tool')[1].disabled);
});

test('mostra condizioni, risultati alternativi e valori come testo', () => {
  const {cards} = display({on:'use',steps:[
    {op:'guard',args:{test:true,otherwise:false},when:{$ref:'input.ability'}},
    {op:'set',as:'result',args:{value:'<b>nome</b>'}},{op:'x.invalid'}
  ]},{advanced:true});
  assert.match(cards[0].text(),/Se input\.ability/);
  assert.match(cards[0].text(),/Altrimenti salta/);
  assert.match(cards[0].text(),/No · Restituisci falso/);
  assert.match(cards[1].text(),/<b>nome<\/b>/);
  assert.match(cards[2].text(),/x.invalid/);
});

test('trascina verso il basso, verso l’alto o fra posizioni equivalenti', () => {
  const {cards,slots,actions} = display(flash);
  const dataTransfer = transfer();
  cards[0].fire('dragstart',{dataTransfer});
  cards[2].fire('dragover',{dataTransfer,clientY:106});
  assert.equal(slots[3].dataset.active,'true');
  cards[2].fire('drop',{dataTransfer,clientY:106});
  assert.equal(slots[3].dataset.active,undefined);
  cards[0].fire('dragend');
  cards[2].fire('dragstart',{dataTransfer});
  cards[0].fire('drop',{dataTransfer,clientY:12});
  slots[3].fire('drop',{dataTransfer});
  slots[2].fire('drop',{dataTransfer});
  assert.deepEqual(actions,[['move',{index:0,to:2}],['move',{index:2,to:0}]]);
});

test('aggiunta dalla raccolta su spazio vuoto o fra schede, esclusi gli ID estranei', () => {
  const {root,slots,actions} = display({on:'use',steps:[]});
  assert.match(root.text(),/Scegli il primo passaggio/);
  const dataTransfer = transfer({'application/x-khuzoe-block':'guard'});
  slots[0].fire('dragover',{dataTransfer});
  assert.equal(dataTransfer.dropEffect,'copy');
  slots[0].fire('drop',{dataTransfer});
  assert.deepEqual(actions,[['add',{index:0,id:'guard'}]]);
  const next = display(flash);
  dataTransfer.setData('application/x-khuzoe-block','token.within');
  next.slots[2].fire('drop',{dataTransfer});
  dataTransfer.setData('application/x-khuzoe-block','x.invalid');
  next.slots[2].fire('drop',{dataTransfer});
  assert.deepEqual(next.actions,[['add',{index:2,id:'token.within'}]]);
});

test('il flusso iniziale mostra frasi di gioco e consente di risalire al tiro di origine',() => {
  const {root,cards,actions} = display(punch,{selected:7});
  assert.doesNotMatch(root.text(),/\$ref|\$calc|activity\.use|attack\.roll|attacco\.hit|secondoColpo|bludgeoning|counter\.streak/);
  assert.match(cards[0].text(),/10 piedi/i);
  assert.match(cards[8].text(),/21/);
  assert.match(cards[8].text(),/critic/i);
  assert.match(cards[9].text(),/pron/i);
  assert.equal(cards[7].byClass('source').length,1);
  const source = cards[7].byClass('source')[0];
  assert.equal(source.attrs['aria-label'],'Vai al passaggio 7');
  source.fire('click');
  assert.deepEqual(actions,[['select',{index:6}]]);
});

test('un riferimento non valido riceve una spiegazione nella vista di gioco',() => {
  const message = 'Risultato non disponibile · secret.path';
  const errors = [{index:2,message}];
  const simple = display(flash,{errors});
  assert.match(simple.cards[2].text(),/risultato che manca/i);
  assert.doesNotMatch(simple.root.text(),/secret\.path/);
  assert.match(display(flash,{errors,advanced:true}).cards[2].text(),/secret\.path/);
});

test('i programmi originali conservano ordine e contenuto durante la generazione delle schede', () => {
  const before = JSON.stringify(manifest);
  for (const rule of manifest.rules) {
    const tree = renderFlow({rule,onAction() {}});
    const cards = tree.children.filter(n => n.className === 'kf-card');
    assert.equal(cards.length,rule.steps.length,rule.id);
    assert(cards.every((card,i) => card.dataset.step === String(i)));
  }
  assert.equal(JSON.stringify(manifest),before);
});
