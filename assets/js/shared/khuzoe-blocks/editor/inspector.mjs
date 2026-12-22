import { catalog } from '../index.mjs';
import { block, description, shapes, refsFor, renameResult, changeShape, variable } from './model.mjs';
import { valueEditor, initialValue, gameField } from './values.mjs';
import { stepText, eventText, blockText, conditionText } from '../game-text.mjs';
import { problemText } from './flow.mjs';

export function node(tag,text,cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
export function btn(label,fn,cls='',icon) {
  const b = node('button',label,cls);
  b.type = 'button';
  b.onclick = fn;
  if (icon) {
    const i = node('i',undefined,'fas fa-' + icon);
    i.setAttribute('aria-hidden','true');
    b.prepend(i);
  }
  return b;
}
export function field(label,control) {
  const l = node('label',undefined,'ka-field');
  l.append(node('span',label),control);
  return l;
}
export function textInput(value,change) {
  const box = node('input');
  box.type = 'text';
  box.value = value;
  box.spellcheck = false;
  if (change) box.onchange = () => change(box.value.trim());
  return box;
}
export function choice(options,value,change) {
  const box = node('select');
  for (const [k,v] of options) box.add(new Option(v,k));
  box.value = value;
  if (change) box.onchange = () => change(box.value);
  return box;
}
function toggle(label,active,change) {
  const input = node('input');
  input.type = 'checkbox';
  input.checked = active;
  input.onchange = () => change(input.checked);
  const el = node('label',label,'ka-toggle');
  el.prepend(input);
  return el;
}
const names = {boolean:'sì / no',integer:'intero',number:'numero',object:'oggetto',array:'elenco',
  string:'testo',null:'nullo',void:'nessuno',inferred:'come il valore'};
export function signatureLabel(op,fields) {
  if (!fields.length) return 'Senza parametri';
  const spec = description(op,fields);
  return fields.map(key => spec.parameters[key].label).join(' · ');
}
// La scelta rapida propone solo verifiche sui risultati già disponibili e
// distingue un «no» esplicito da un tiro annullato (nessuna risposta).
function outcomeOptions(rule,index) {
  const options = [];
  function offer(pos,key,ref,negative = 'No · ' + key) {
    const label = 'Passaggio ' + (pos+1) + ' · ';
    options.push([label + key,ref],[label + negative,{$calc:'eq',args:[ref,false]}]);
  }
  rule.steps.slice(0,index).forEach(({as,op,args},pos) => {
    if (!as) return;
    const meta = description(op,Object.keys(args ?? {}));
    if (op === 'attack.roll' && meta.resultPaths?.includes('hit')) {
      offer(pos,'Attacco a segno',{$ref:as+'.hit'},'Attacco mancato');
      offer(pos,'Colpo critico',{$ref:as+'.critical'},'Attacco non critico');
    } else if (op === 'save.roll') {
      offer(pos,'Tiro salvezza riuscito',{$calc:'coalesce',args:[{$ref:as+'.success'},{$ref:as}]},'Tiro salvezza fallito');
    } else if (meta.returns.includes('boolean') && meta.returns.every(t => t === 'boolean' || t === 'null')) {
      offer(pos,conditionText({$ref:as},rule),{$ref:as});
    }
  });
  return options;
}

function gameCondition(rule,index,edit) {
  const step = rule.steps[index];
  if (step.commit) return;
  const guard = step.op === 'guard';
  const current = guard ? step.args.test : step.when;
  const options = outcomeOptions(rule,index);
  if (!guard && current === undefined && !options.length) return;
  const title = guard ? 'Continua solo se' : 'Quando eseguirlo';
  options.unshift(['Sempre',guard ? true : undefined]);
  let selected = options.findIndex(([,v]) => JSON.stringify(v) === JSON.stringify(current));
  if (selected === -1) {
    selected = options.length;
    options.push([conditionText(current,rule),current]);
  }
  const control = choice(options.map(([label],i) => [String(i),label]),String(selected),i => edit(s => {
    const next = options[Number(i)][1];
    if (guard) s.args.test = next;
    else if (next === undefined) delete s.when;
    else s.when = next;
  }));
  const group = node('div',undefined,'kv-condition');
  group.append(field(title,control));
  if (current !== undefined && current !== true) {
    const detail = guard ? 'Se la verifica fallisce, l’automazione termina.' : 'Se la condizione non si verifica, si salta solo questo passaggio.';
    group.append(node('p',detail));
  }
  return group;
}

const simpleTitles = new Map([
  ['guard','Verifica'],['set','Ricorda un valore'],['return','Conclusione'],
  ['program.run','Passaggi collegati'],['dice.roll','Tiro dei dadi'],['range.check','Portata']
]);
function showGame({box,rule,index,edit,editEvent,openRule,setAdvanced}) {
  const step = rule.steps[index];
  if (!step) {
    box.append(node('h3','Come si attiva'),node('p',eventText(rule.on),'kv-intro'),
      btn('Cambia evento',editEvent,'ka-secondary','pen'));
  } else {
    const op = step.op;
    const fields = Object.keys(step.args ?? {});
    const signature = description(op,fields);
    box.append(node('h3',simpleTitles.get(op) ?? blockText(op)),
      node('p',stepText(step,rule),'kv-intro'));
    const controls = node('div',undefined,'kv-play');
    let count = 0;
    for (const key of fields) {
      const spec = signature.parameters[key];
      const value = step.args[key];
      if (spec.format === 'program-id' || spec.items?.format === 'program-id') {
        const links = Array.isArray(value) ? value : [value];
        links.forEach((id,i) => {
          if (!id) return;
          controls.append(btn('Apri i passaggi collegati' + (links.length > 1 ? ' · ' + (i+1) : ''),
            () => openRule(id),'ka-link','arrow-right'));
          count++;
        });
        continue;
      }
      if (op === 'guard' || op === 'return') continue;
      const control = gameField({rule,index,op,key,spec,value,onChange:v => edit(s => { s.args[key] = v; })});
      if (control) {
        controls.append(control);
        count++;
      }
    }
    if (count) box.append(controls);
    const condition = gameCondition(rule,index,edit);
    if (condition) box.append(condition);
  }
  if (setAdvanced) box.append(btn('Modifica avanzata',() => setAdvanced(true),'ka-link','sliders'));
}

export function inspector({container,project,rule,index,mutate,editEvent,openRule,addRule,inspectTrial,errors=[],advanced=false,setAdvanced}) {
  const s = rule.steps[index];
  const edit = fn => mutate(r => fn(r.steps[index],r));
  const box = container;
  box.replaceChildren();
  const issues = errors.filter(x => x.id === rule.id && x.index === index);
  for (const issue of issues) box.append(node('p',advanced ? issue.message : problemText(issue.message),'ka-problem'));
  if (!advanced) return showGame({box,rule,index,edit,editEvent,openRule,setAdvanced});
  const refs = refsFor(rule,Math.max(index,0),project.trial.input);
  if (!s) {
    box.append(node('h3','Evento iniziale'),node('p','Il programma viene valutato quando si verifica questo evento.'),
      node('code',rule.on),node('h4','Programma'),node('code',rule.id),
      btn('Modifica evento e ID',editEvent,'ka-secondary','pen'),
      btn('Dati della prova',inspectTrial,'ka-link','flask'),
      btn('Nuovo sottoprogramma',addRule,'ka-link','plus'));
    return;
  }
  const op = s.op;
  const meta = block(op);
  const variants = shapes(op);
  const fields = Object.keys(s.args ?? {}).sort();
  const signature = description(op,fields);
  const position = variants.findIndex(v => v.fields.slice().sort().join() === fields.join());
  box.append(node('h3',meta.label),node('code',op),node('p',meta.description));
  if (variants.length > 1) {
    const options = variants.map((v,i) => [i,(i+1) + ' · ' + signatureLabel(op,v.fields)]);
    const dropdown = choice(options,String(position),value => {
      const current = variants[position].fields;
      const next = variants[Number(value)].fields;
      if (current.some(k => !next.includes(k)) &&
        !confirm('I parametri assenti nella nuova combinazione verranno rimossi. Puoi annullare la modifica. Continuare?')) {
        dropdown.value = String(position); return;
      }
      edit(step => changeShape(step,next,initialValue));
    });
    dropdown.title = options[position]?.[1] ?? '';
    box.append(field('Combinazione di parametri',dropdown));
  }
  if (fields.length) box.append(node('h4','Parametri'));
  for (const k of fields) {
    const spec = signature.parameters[k];
    if (spec.format === 'program-id' || spec.items?.format === 'program-id') {
      const multiple = spec.items?.format === 'program-id';
      const links = multiple ? (Array.isArray(s.args[k]) ? s.args[k] : []) : [s.args[k]];
      for (const [i,id] of links.entries()) {
        const options = project.manifest.rules.map(r => [r.id,r.id]);
        if (!options.some(([key]) => key === id)) options.unshift([id,id || 'Seleziona un programma']);
        const pick = choice(options,id,value => edit(step => {
          if (multiple) step.args[k][i] = value;
          else step.args[k] = value;
        }));
        box.append(field(multiple ? spec.label + ' · ' + (i+1) : spec.label,pick));
        if (id) box.append(btn('Apri programma',() => openRule(id),'ka-link','arrow-right'));
        if (multiple) box.append(btn('Rimuovi collegamento',() => edit(step => step.args[k].splice(i,1)),'ka-link','unlink'));
      }
      if (multiple) box.append(btn('Collega programma',() => edit(step => {
        step.args[k] = [...links,''];
      }),'ka-secondary','link'));
      box.append(btn('Nuovo sottoprogramma',() => addRule(index,k,multiple),'ka-link','plus'));
    } else {
      box.append(valueEditor({key:k,spec,label:spec.label,refs,value:s.args[k],
        onChange:value => edit(step => { step.args[k] = value; })}));
    }
  }
  if (signature.returns.some(t => t !== 'void')) {
    box.append(node('h4','Risultato'));
    const output = signature.returns.map(t => names[t] ?? t).join(' / ');
    box.append(node('p',output,'ka-type'));
    if (op !== 'set') box.append(toggle('Usa nei passaggi successivi',!!s.as,enabled => edit((step,r) => {
      if (enabled) step.as = variable(r,op); else delete step.as;
    })));
    if (s.as || op === 'set') {
      box.append(field('Nome del risultato',textInput(s.as ?? '',v => mutate(r => renameResult(r,index,v)))));
      if (signature.resultPaths?.length)
        box.append(node('p','Campi utilizzati nel catalogo · ' + signature.resultPaths.join(', ')));
    }
  }
  if (!s.commit) {
    box.append(node('h4','Condizione'));
    const has = Object.hasOwn(s,'when');
    box.append(toggle('Esegui solo se…',has,enabled => edit(step => {
      if (enabled) step.when = refs.length ? {$ref:refs.at(-1)} : true;
      else delete step.when;
    })));
    if (has) box.append(valueEditor({label:'Condizione',spec:{types:['json']},value:s.when,refs,
      onChange:v => edit(step => { step.when = v; })}));
  }
  if (meta.compensation || catalog.operations.some(item => item.confirmation === op)) {
    box.append(node('h4','Transazione'));
    const flag = meta.compensation ? 'rollback' : 'commit';
    box.append(toggle(meta.compensation ? 'Prenota con rimborso automatico' : 'Conferma la prenotazione',
      !!s[flag],enabled => edit((step,r) => {
        if (!enabled) { delete step[flag]; return; }
        step[flag] = meta.compensation ?? true;
        if (flag === 'commit') delete step.when;
        step.as ||= variable(r,op);
        if (r.steps[index+1]?.op !== 'guard') r.steps.splice(index+1,0,{
          op:'guard',args:{test:{$ref:step.as},otherwise:false}
        });
      })));
    if (s[flag]) box.append(node('p','La transazione richiede una guardia sul risultato e una conferma con flow.commit.'));
  }
}
