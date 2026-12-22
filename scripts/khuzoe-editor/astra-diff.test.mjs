import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffSteps,renderAstraDiff } from '../../assets/js/shared/khuzoe-blocks/editor/astra-diff.mjs';

class Element {
  children = [];
  text = '';
  constructor(tag) { this.tag = tag; }
  append(...nodes) { this.children.push(...nodes); }
  set innerHTML(_) { throw Error('Astra non può fornire HTML'); }
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text+this.children.map(n => n.textContent).join(''); }
  find(tag) { return [...(this.tag === tag ? [this] : []),...this.children.flatMap(n => n.find(tag))]; }
}
globalThis.document = {createElement:tag => new Element(tag)};
const rule = (...steps) => ({id:'custom.prova',on:'attack.hit',steps});
const roll = formula => ({op:'dice.roll',args:{formula},as:'danno'});
const guard = test => ({op:'guard',args:{test}});
const done = {op:'return',args:{value:{$ref:'danno'}}};

test('Gioco mostra attivazione, tiro e cambi di valore senza codici o JSON',() => {
  const tree = renderAstraDiff(rule(roll('1d6'),done),rule(roll('2d8'),done));
  assert.match(tree.textContent,/Quando un attacco va a segno/);
  assert.match(tree.textContent,/2d8/);
  assert.match(tree.textContent,/Prima · .*1d6/);
  assert.doesNotMatch(tree.textContent,/custom\.prova|attack\.hit|dice\.roll|\$ref|\{"/);
  assert.equal(tree.find('pre').length,0);
  const details = tree.find('details')[0];
  details.open = true;
  details.ontoggle();
  assert.match(details.textContent,/dice\.roll/);
});

test('creazione avanzata con nomi del catalogo, formule e riferimenti. Il testo proposto resta inerte',() => {
  const markup = '<img src=x onerror=alert(1)>';
  const tree = renderAstraDiff(null,rule(guard({$ref:'input.colpito'}),roll('1d8'),done,{op:'return',args:{value:markup}}),{advanced:true});
  assert.equal(tree.className,'ka-astra-diff');
  assert.match(tree.textContent,/4 passaggi/);
  assert.match(tree.textContent,/Verifica condizione.*input.colpito/);
  assert.match(tree.textContent,/Tira una formula.*Formula “1d8”.*→ danno/);
  assert.match(tree.textContent,/Restituisci risultato.*Valore danno/);
  assert.equal(tree.find('summary').length,4);
  assert.equal(tree.find('img').length,0);
  assert.ok(tree.textContent.includes(markup));
});

test('la modifica espone prima e dopo per evento, condizione, assegnazione e argomenti distinti',() => {
  const prev = rule(guard(false),{...roll('1d6'),when:{$ref:'input.critico'}},done);
  const next = {...rule(guard(true),{...roll('2d6'),as:'risultato'},{op:'return',args:{value:{$ref:'risultato'}}}),on:'damage.before'};
  const copy = structuredClone([prev,next]);
  const tree = renderAstraDiff(prev,next,{advanced:true});
  assert.deepEqual(tree.find('del').map(n => n.textContent),['“attack.hit”','falso','input.critico','“danno”','“1d6”','danno']);
  assert.deepEqual(tree.find('ins').map(n => n.textContent),['“damage.before”','vero','assente','“risultato”','“2d6”','risultato']);
  assert.match(tree.textContent,/Esegui se input.critico → assente/);
  assert.deepEqual([prev,next],copy);
});

test('due blocchi uguali intorno a un inserimento non vengono segnalati come modificati',() => {
  const a = guard(true), b = guard(false), x = guard({$ref:'input.ok'});
  assert.deepEqual(diffSteps([a,b],[x,a,b]).map(r => r.kind),['add','same','same']);
  assert.deepEqual(diffSteps([a,x,b],[a,b]).map(r => r.kind),['same','remove','same']);
  assert.equal(diffSteps([a],[{args:{test:true},op:'guard'}])[0].kind,'same');
  assert.equal(diffSteps([{op:'flow.commit'}],[{op:'flow.commit',args:{}}])[0].kind,'same');
});

test('i passaggi invariati sono compressi, quelli sostituiti restano visibili',() => {
  const tree = renderAstraDiff(rule(guard(true),roll('1d8'),done),rule(guard(true),roll('1d8'),guard(false)));
  const [group] = tree.find('details');
  assert.equal(group.children[0].textContent,'2 passaggi invariati');
  assert.ok(!group.open);
  assert.deepEqual(tree.find('small').map(n => n.textContent),['Rimosso','Aggiunto']);
  assert.deepEqual(tree.children.slice(-2).map(n => n.className),['kad-row kad-remove','kad-row kad-add']);
});

test('una differenza oltre la fine del riassunto è comunque leggibile',() => {
  const value = 'a'.repeat(160);
  const tree = renderAstraDiff(rule(guard(value+'x')),rule(guard(value+'y')),{advanced:true});
  assert.ok(tree.find('del')[0].textContent.includes(value+'x'));
  assert.ok(tree.find('ins')[0].textContent.includes(value+'y'));
});
