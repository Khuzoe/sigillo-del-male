import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalog, contractFor } from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { initialValue, valueEditor } from '../../assets/js/shared/khuzoe-blocks/editor/values.mjs';
import { inspector } from '../../assets/js/shared/khuzoe-blocks/editor/inspector.mjs';
import { localExamples } from '../../assets/js/shared/khuzoe-blocks/local-examples.mjs';
import { projectFrom, errorsFor } from '../../assets/js/shared/khuzoe-blocks/editor/model.mjs';

// DOM minimo per esercitare modifiche e tipi dei campi senza browser.
class Element {
  children = [];
  attrs = {};
  constructor(tag) { this.tag = tag; }
  setAttribute(name,value) { this.attrs[name] = value; }
  append(...items) { this.children.push(...items); }
  prepend(...items) { this.children.unshift(...items); }
  add(option) { this.append(option); }
  replaceChildren(...items) { this.children = items; }
  get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); }
  focus() {}
  select() {}
  *all() {
    yield this;
    for (const child of this.children) yield* child.all();
  }
  get(label) {
    const found = [...this.all()].find(el => el.attrs['aria-label'] === label);
    assert(found,'Manca il controllo ' + label);
    return found;
  }
  change(label,value) {
    const field = this.get(label);
    field.value = value;
    field.onchange();
  }
}
globalThis.document = {createElement:tag => new Element(tag)};
globalThis.Option = class extends Element {
  constructor(text,value) { super('option'); this.textContent = text; this.value = value; }
};
function make(value,spec = {types:['json']}) {
  const values = [];
  const root = valueEditor({label:'Prova',value,spec,refs:['input.bonus','die.total'],onChange:v => values.push(v)});
  return {root,values};
}

const punch = () => projectFrom(localExamples.find(row => row.entry === 'esempio.pugno'));
function panel(project,index,options={}) {
  const container = new Element('div');
  const rule = project.manifest.rules[0];
  inspector({container,project,rule,index,mutate:change => change(rule),...options});
  return container;
}
test('vista di gioco del pugno, parametri modificabili senza nomi interni o formule tecniche',() => {
  const p = punch();
  const {steps} = p.manifest.rules[0];
  for (let i=-1;i<steps.length;i++) {
    const text = [...panel(p,i).all()].map(el => el.textContent).join(' ');
    assert.doesNotMatch(text,/attacco\.hit|\$ref|\$calc|esempio\.pugno|activity\.use|dice\.roll|bludgeoning|JSON|secondoColpo/);
  }
  panel(p,0).change('Distanza in piedi','15');
  panel(p,4).change('Colpi consecutivi richiesti','3');
  panel(p,6).change('Con un critico','6');
  panel(p,6).change('Senza critico','3');
  panel(p,7).change('Quantità da applicare','');
  panel(p,7).change('Quantità','12');
  assert.equal(steps[7].args.amount,12);
  panel(p,7).change('Quantità da applicare',steps[6].as);
  assert.deepEqual(steps[7].args.amount,{$ref:steps[6].as});
  panel(p,7).change('Tipo di danno','fire');
  panel(p,8).change('Caratteristica','dex');
  panel(p,8).change('Classe difficoltà (CD)','17');
  panel(p,9).change('Condizione','grappled');
  panel(p,10).change('Bonus agli attacchi','1d6');
  panel(p,10).change('Chi riceve l’effetto','targets');
  assert.equal(steps[0].args.feet,15);
  assert.equal(steps[4].args.threshold,3);
  assert.deepEqual(steps[6].args.count,{$calc:'if',args:[{$ref:'attacco.critical'},6,3]});
  assert.equal(steps[7].args.type,'fire');
  assert.deepEqual(steps[8].args,{ability:'dex',dc:17});
  assert.equal(steps[9].args.status,'grappled');
  assert.deepEqual(steps[10].args.changes,[['attacks','1d6'],['allSaves','1d4']]);
  assert.deepEqual(steps[10].args.recipients,{selection:'targets',distinct:true});
  assert.deepEqual(errorsFor(p),[]);
});
test('i collegamenti tra passaggi si modificano per nome e la vista avanzata rimane raggiungibile',() => {
  const p = punch();
  let advanced = false;
  const root = panel(p,9,{setAdvanced:value => { advanced = value; }});
  const controls = [...root.all()];
  const choice = controls.find(el => el.tag === 'select' && el.children.some(o => o.textContent.includes('Attacco a segno')));
  const step = p.manifest.rules[0].steps[9];
  choice.value = choice.children.find(o => o.textContent.includes('Attacco a segno')).value;
  choice.onchange();
  assert.deepEqual(step.when,{$ref:'attacco.hit'});
  choice.value = '0';
  choice.onchange();
  assert.equal('when' in step,false);
  controls.find(el => el.textContent === 'Modifica avanzata').onclick();
  assert.equal(advanced,true);
  const full = [...panel(p,9,{advanced}).all()];
  assert.ok(full.some(el => el.tag === 'code' && el.textContent === 'condition.apply'));
});

test('ciascuna delle 902 firme crea tutti i suoi controlli con il valore iniziale', () => {
  let total = 0;
  for (const op of catalog.operations) for (const variant of op.variants) {
    const contract = contractFor(op.id,variant.fields);
    for (const spec of Object.values(contract.parameters)) {
      const {root,values} = make(initialValue(spec),spec);
      assert(root.get('Tipo di Prova').value);
      assert.equal(values.length,0);
    }
    total++;
  }
  assert.equal(total,902);
});
test('numeri, booleani, null ed enumerazioni preservano il tipo', () => {
  const numeric = make(4,{types:['integer'],minimum:1});
  numeric.root.change('Prova','');
  numeric.root.change('Prova','7');
  assert.deepEqual(numeric.values,[7]);
  const flag = make(false,{types:['boolean','null']});
  flag.root.change('Prova','true');
  flag.root.change('Tipo di Prova','null');
  assert.deepEqual(flag.values,[true,null]);
  const die = make(6,{types:['integer'],enum:[6,8,12]});
  die.root.change('Prova','2');
  assert.deepEqual(die.values,[12]);
});
test('collegamenti dall’elenco, percorsi personalizzati e passaggio a valore costante', () => {
  const {root,values} = make({$ref:'input.bonus'},{types:['integer'],minimum:2});
  root.change('Collega Prova','die.total');
  root.change('Collega Prova','');
  assert.equal(root.get('Percorso per Prova').hidden,false);
  root.change('Percorso per Prova',' input.altro ');
  root.change('Tipo di Prova','integer');
  assert.deepEqual(values,[{$ref:'die.total'},{$ref:'input.altro'},2]);
});
test('tutti gli operatori sono disponibili, arità, variadici e riferimenti fold rispettati', () => {
  const start = {$calc:'add',args:[2,3]};
  for (const op of catalog.operators) {
    const {root,values} = make(start);
    const menu = root.get('Operazione per Prova');
    assert(menu.children.some(row => row.value === op.id && row.textContent === op.label));
    root.change('Operazione per Prova',op.id);
    const [changed] = values;
    assert.equal(changed.$calc,op.id);
    assert(changed.args.length >= op.minArgs && changed.args.length <= op.maxArgs);
    assert(make(changed).root.get('Operazione per Prova').value === op.id);
  }
  const variadic = make(start);
  variadic.root.get('Aggiungi valore a Somma').onclick();
  variadic.root.get('Rimuovi Valore 1').onclick();
  assert.deepEqual(variadic.values,[{$calc:'add',args:[2,3,0]},{$calc:'add',args:[3]}]);
  const fold = make({$calc:'fold',args:[[],0,{$ref:'$row'}]});
  fold.root.change('Collega Aggiorna il totale','$memo');
  assert.deepEqual(fold.values,[{$calc:'fold',args:[[],0,{$ref:'$memo'}]}]);
});
test('cambio annidato, rimozione e riordino non modificano la sorgente', () => {
  const origin = Object.freeze({$calc:'if',args:Object.freeze([true,Object.freeze(['prima','seconda']),null])});
  const branch = make(origin);
  branch.root.change('Elemento 1','nuova');
  branch.root.get('Sposta giù elemento 1').onclick();
  branch.root.get('Rimuovi elemento 2').onclick();
  assert.deepEqual(branch.values.map(v => v.args[1]),[['nuova','seconda'],['seconda','prima'],['prima']]);
  assert.deepEqual(origin.args[1],['prima','seconda']);
});
test('campi facoltativi esclusivi, chiavi riservate e correzione del JSON', () => {
  const schema = contractFor('effect.attach',['cost','params']).parameters.params.properties.changes.items;
  const change = make({field:'flightSpeed',value:'60'},schema);
  change.root.change('Aggiungi campo a Prova','feet');
  assert.deepEqual(change.values,[{field:'flightSpeed',feet:1}]);
  const own = make({});
  own.root.get('Nome del campo in Prova').value = '__proto__';
  own.root.get('Aggiungi campo a Prova').onclick();
  own.root.change('Tipo di Prova','json');
  const field = own.root.get('JSON di Prova');
  for (const input of ['{','{"constructor":true}','{"x":1e999}','{"$ref":true}','{"$calc":"if"}','{"costo":2}']) {
    field.value = input;
    own.root.get('Applica JSON a Prova').onclick();
  }
  assert.deepEqual(own.values,[{costo:2}]);
});
