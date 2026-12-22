import { catalog,checkManifest,search } from '../index.mjs';
import { examples } from '../simulator/examples.mjs';
import { localExamples } from '../local-examples.mjs';
import { readScenario,LIMITS } from '../simulator/session.mjs';
import { valueEditor,initialValue } from './values.mjs';
import { renderFlow,problemText } from './flow.mjs';
import { blockText,eventText } from '../game-text.mjs';
import { node,btn,textInput,field,choice,inspector } from './inspector.mjs';
import { block,instructions,shapes,variable,createStep,subset,reorder,validId,makeHistory,
  projectFrom,duplicateProject,renameRule,emptyProject,readProject,errorsFor,simulation,exportManifest,FORMAT } from './model.mjs';
import { draftStore } from './drafts.mjs';
import { mountAstra } from './astra.mjs';

const featured = new Map(Object.entries({
  'dice.roll':['dice-d20','dado dadi tira lancia'],'hp.give':['heart','cura guarisci punti ferita recupera pf'],
  'damage.apply':['burst','infliggi danni danno'],'attack.roll':['crosshairs','attacco colpire'],
  'counter.streak':['hand-fist','pugno sequenza secondo colpo colpi consecutivi'],
  'save.roll':['shield-halved','salvezza ts'],'effect.apply':['wand-magic-sparkles','applica effetto'],
  'reaction.offer':['bolt','reazione'],'choice.confirm':['circle-question','chiedi conferma'],
  'movement.push':['wind','spinta spingi'],'token.within':['ruler','distanza portata'],
  'resource.pay':['coins','consuma uso risorsa'],'guard':['diamond','condizione se verifica'],
  'number.request':['hashtag','chiedi numero']
}));
const common = [...featured.keys()];
// Esempi modificabili per i passaggi appena aggiunti. Mai sovrascrivere una regola esistente.
const gameDefaults = new Map(Object.entries({
  'hp.give':{amount:1,self:false,type:'healing'},
  'damage.apply':{amount:1,type:'bludgeoning'},
  'attack.roll':{mode:'melee',spell:false},
  'save.roll':{ability:'str',dc:15},
  'effect.apply':{changes:[['attacks','1d4'],['allSaves','1d4']],concentration:true,
    recipients:{selection:'self',distinct:true},seconds:60},
  'choice.confirm':{prompt:'Vuoi usare questa capacità?'},
  'reaction.offer':{label:'Reazione',bonus:1},
  'number.request':{label:'Quanti piedi hai percorso?',minimum:0,start:0},
  'movement.push':{feet:5,optional:true},
  'token.within':{feet:30},
  'resource.pay':{}
}));
const icons = {guard:'diamond',set:'tag',return:'arrow-turn-down',read:'eye',choice:'code-branch',
  roll:'dice-d20',write:'wand-magic-sparkles',control:'shuffle',notify:'message'};
const categories = [['','Tutti i passaggi'],['roll','Tiri di dado'],['choice','Scelte e domande'],
  ['write','Effetti e modifiche'],['read','Controlli e informazioni'],['notify','Messaggi'],
  ['internal','Condizioni e risultati'],['control','Ordine delle azioni']];
const samples = new Map(examples.map(e => [e.id,e]));
const pretty = v => JSON.stringify(v,null,2);
const slug = name => name.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,100);
const defaults = {on:'use',name:'Nuova automazione'};
const commonEvents = ['use','attack.hit','attack.beforeDamage','spell.cast','damage.before','damage.applied',
  'roll.complete','turn.start','turn.end'];

export async function mountEditor({root,$,scope,notice,loadArchive,campaign,simulate,app}) {
  let store, current, history, active, selected = -1, insertAt, errors = [], unsaved = false;
  let palettes = 60, astra, advanced = false;
  const dialog = $('dialog');
  const body = $('dialog-body');
  const isLive = () => !scope.signal.aborted && root.isConnected;
  const project = () => history.value.project;
  const rule = () => project().manifest.rules.find(r => r.id === active);
  function partLabel(id) {
    const p = project(), r = p.manifest.rules.find(r => r.id === id);
    if (advanced) return (id === p.entry ? '◆ ' : '') + id;
    if (!r) return 'Parte mancante';
    const branch = p.manifest.rules.filter(r => r.id !== p.entry).indexOf(r);
    return (id === p.entry ? 'Inizio' : 'Ramo ' + (branch+1)) + ' · ' + eventText(r.on);
  }
  function setAdvanced(value) {
    if (value === advanced) return;
    advanced = value;
    root.classList.toggle('ka-advanced',value);
    $('simple').setAttribute('aria-pressed',String(!value));
    $('advanced').setAttribute('aria-pressed',String(value));
    render({reset:true});
    palette();
  }
  const close = () => dialog.close();
  function fail(e) {
    if (!isLive()) return;
    if (dialog.open) $('error').textContent = e.message ?? String(e);
    else notice(e.message ?? String(e),true);
  }
  function guard(fn) {
    return (...args) => { try { Promise.resolve(fn(...args)).catch(fail); } catch (e) { fail(e); } };
  }
  function modal(title) {
    dialog.querySelector('h2').textContent = title;
    $('error').textContent = '';
    body.replaceChildren();
    if (!dialog.open) dialog.showModal();
  }
  function action(label,fn,icon) {
    return btn(label,guard(fn),'ka-secondary ka-wide',icon);
  }
  function updateLabel(text) {
    $('save-state').textContent = text;
    $('save-state').classList.toggle('ka-problem',unsaved);
  }
  function save() {
    try {
      if (!store) throw Error('Archivio del browser non disponibile.');
      current = store.save(project(),current);
      unsaved = false;
      updateLabel('Salvata in locale');
      if (current.conflict) notice('Una seconda scheda ha modificato la bozza. Ho salvato una copia separata.');
      return true;
    } catch (e) {
      unsaved = true;
      updateLabel('Non salvata');
      fail(Error('Salvataggio locale non riuscito. Esporta la bozza per conservarla. ' + e.message));
      return false;
    }
  }
  function openProject(value,origin=null,write=false) {
    if (!isLive()) return;
    if (unsaved && !save()) throw Error('Esporta la bozza corrente prima di aprirne un’altra.');
    const data = readProject(value);
    history = makeHistory({project:data});
    astra?.reset();
    current = origin;
    if (origin && store) store.select(origin.id);
    active = data.entry;
    selected = rule().steps.findIndex(s => s.op === 'dice.roll');
    if (selected === -1 && rule().steps.length) selected = 0;
    insertAt = null;
    unsaved = false;
    close();
    root.classList.remove('ka-picking','ka-editing');
    $('flow').scrollTop = 0;
    $('props').scrollTop = 0;
    updateLabel(origin ? 'Salvata in locale' : 'Copia modificabile');
    if (write) save();
    render();
  }
  function change(fn,{scroll=false,reset=false}={}) {
    try {
      const updated = history.change(state => {
        const p = state.project;
        const r = p.manifest.rules.find(item => item.id === active);
        fn(r,p);
        if (p.manifest.rules.length > LIMITS.draftRules || p.manifest.rules.some(x => x.steps.length > catalog.limits.stepsPerRule))
          throw Error('Limite dei programmi o dei passaggi superato.');
      });
      if (updated) save();
    } catch (e) { fail(e); }
    render({scroll,reset});
  }
  function restore(name) {
    if (name === 'undo' ? !history.canUndo : !history.canRedo) return;
    history[name]();
    insertAt = null;
    save();
    render({scroll:true,reset:true});
  }
  function openRule(id) {
    if (!project().manifest.rules.some(r => r.id === id)) return fail(Error('Programma assente · ' + id));
    active = id; selected = -1; insertAt = null;
    $('flow').scrollTop = 0;
    render({reset:true});
  }
  function focusStep(index) {
    selected = index;
    insertAt = null;
    root.classList.remove('ka-picking');
    root.classList.add('ka-editing');
    render({reset:true,scroll:true});
  }
  function render({scroll=false,reset=false}={}) {
    if (!isLive()) return;
    const p = project();
    if (!rule()) active = p.entry;
    const r = rule();
    if (selected >= r.steps.length) selected = r.steps.length-1;
    const step = r.steps[selected];
    $('title').querySelector('span').textContent = p.title;
    $('undo').disabled = !history.canUndo;
    $('redo').disabled = !history.canRedo;
    errors = errorsFor(p);
    $('valid').replaceChildren(node('i',undefined,'fas fa-' + (errors.length ? 'triangle-exclamation' : 'circle-check')),
      node('span',errors.length ? errors.length + (errors.length === 1 ? ' problema' : ' problemi') : 'Pronta'));
    $('valid').classList.toggle('ka-problem',!!errors.length);
    $('test').disabled = !!errors.length;
    $('test').title = errors.length ? advanced ? errors[0].message : problemText(errors[0].message) :
      'Prova l’automazione dall’inizio senza modificare la partita';
    const count = r.steps.length + (r.steps.length === 1 ? ' passaggio' : ' passaggi');
    const options = p.manifest.rules.map(s => new Option(!advanced && p.manifest.rules.length === 1 ? count : partLabel(s.id),s.id));
    $('rule').replaceChildren(...options);
    $('rule').value = r.id;
    $('rule').title = (advanced ? r.id : eventText(r.on)) + ' · ' + count;
    $('rule').disabled = options.length === 1;
    const flow = renderFlow({rule:r,selected,errors:errors.filter(e => e.id === r.id),onAction,advanced});
    $('flow').replaceChildren(flow);
    $('properties').textContent = step ? 'Passaggio ' + (selected+1) : 'Attivazione';
    const props = $('props'), pos = props.scrollTop;
    inspector({container:props,project:p,rule:r,index:selected,mutate:change,editEvent:() => eventDialog('edit'),advanced,setAdvanced,
      openRule,addRule:(index,key,multiple) => eventDialog('sub',{index,key,multiple}),inspectTrial:trialDialog,errors});
    props.scrollTop = reset ? 0 : pos;
    updateInsert();
    if (scroll) flow.querySelector(selected < 0 ? '[data-flow-event]' : '[data-step="' + selected + '"]')
      ?.scrollIntoView({block:'nearest'});
  }
  function updateInsert() {
    const where = insertAt ?? (selected < 0 ? 0 : selected+1);
    $('insert').textContent = !rule().steps.length ? 'Scegli qui il primo passaggio.' :
      'Clicca per aggiungere ' + (where === 0 ? 'all’inizio' : 'dopo il passaggio ' + where) + ' o trascina dove preferisci.';
  }
  function insert(id,at) {
    if (!block(id)) throw Error('Blocco sconosciuto.');
    const index = Math.min(rule().steps.length,at ?? insertAt ?? selected+1);
    const preset = advanced ? null : gameDefaults.get(id);
    const fields = preset ? Object.keys(preset) : id === 'dice.roll' ? ['formula'] : shapes(id)[0].fields;
    change(r => {
      const step = createStep(r,id,initialValue,fields,index);
      if (preset) step.args = structuredClone(preset);
      const previous = r.steps[index-1];
      if (previous?.as) {
        const result = {$ref:previous.as};
        if (id === 'guard') {
          if (!advanced && previous.op === 'attack.roll') step.args.test = {$ref:previous.as+'.hit'};
          else if (!advanced && previous.op === 'save.roll')
            step.args.test = {$calc:'coalesce',args:[{$ref:previous.as+'.success'},result]};
          else step.args.test = result;
        }
        if (id === 'return') step.args.value = result;
        if (preset && previous.op === 'dice.roll' && ['hp.give','damage.apply'].includes(id)) step.args.amount = result;
      }
      r.steps.splice(index,0,step);
      selected = index; insertAt = null;
    },{scroll:true,reset:true});
    root.classList.remove('ka-picking');
    root.classList.add('ka-editing');
  }
  function chooseSlot(index) {
    insertAt = index;
    root.classList.remove('ka-editing');
    root.classList.add('ka-picking');
    updateInsert();
    $('query').focus();
    $('query').select();
  }
  function onAction(action,{index,to,id}={}) {
    if (action === 'select' || action === 'event') return focusStep(action === 'event' ? -1 : index);
    if (action === 'insert') return chooseSlot(index);
    if (action === 'add') return insert(id,index);
    if (!['duplicate','up','down','move','remove'].includes(action)) return;
    insertAt = null;
    change(r => { selected = reorder(r,action,index,to); },{scroll:true,reset:true});
  }
  function palette() {
    const q = $('query').value.trim().toLowerCase();
    const kind = $('kind').value;
    const matches = new Set(search(q,{kind:kind || undefined}));
    const words = q.split(/\s+/);
    const slots = [...instructions.values(),...catalog.operations].filter(item => {
      if (kind && (item.kind ?? 'internal') !== kind) return false;
      if (!q || matches.has(item)) return true;
      const text = [item.id,item.label,blockText(item.id),featured.get(item.id)?.[1],
        !item.kind ? item.description : ''].join(' ').toLowerCase();
      return words.every(w => text.includes(w));
    });
    const rank = entry => entry.id === q ? -1 : common.includes(entry.id) ? common.indexOf(entry.id) : common.length;
    slots.sort((a,b) => rank(a)-rank(b));
    $('count').textContent = slots.length;
    const box = $('choices');
    box.replaceChildren();
    if (!slots.length) box.append(node('p','Nessun passaggio trovato. Prova con un altro nome o cambia categoria.'));
    for (const [i,item] of slots.slice(0,palettes).entries()) {
      if (!q && !kind && (i === 0 || i === common.length))
        box.append(node('h4',i === 0 ? 'Azioni frequenti' : 'Altri passaggi'));
      const category = item.kind ?? item.id;
      const button = btn('',guard(() => insert(item.id)),'ka-block',featured.get(item.id)?.[0] ?? icons[category]);
      button.dataset.kind = category;
      const text = node('span');
      text.append(node('strong',advanced ? item.label : blockText(item.id)));
      if (advanced) text.append(node('code',item.id));
      button.append(text);
      if (advanced) button.title = item.description;
      button.draggable = true;
      button.ondragstart = event => {
        event.dataTransfer.effectAllowed = 'copy';
        event.dataTransfer.setData('application/x-khuzoe-block',item.id);
      };
      box.append(button);
    }
    if (slots.length > palettes) box.append(btn('Mostra altri',() => {
      const pos = box.scrollTop;
      palettes += 60;
      palette();
      box.scrollTop = pos;
    },'ka-link'));
  }
  function problems() {
    modal('Verifica della bozza');
    if (!errors.length) body.append(node('p','I passaggi sono collegati. Scegli Prova per vedere cosa accade durante il gioco.'),
      action('Prova ora',() => { close(); $('test').click(); },'play'));
    else body.append(node('p','Scegli una voce per correggerla nell’editor.'));
    for (const issue of errors.slice(0,80)) {
      const where = issue.index >= 0 ? 'Passaggio ' + (issue.index+1) : 'Attivazione';
      const prefix = advanced || project().manifest.rules.length > 1 ? partLabel(issue.id) + ' · ' : '';
      body.append(btn(prefix + where + ' — ' + (advanced ? issue.message : problemText(issue.message)),() => {
        close(); active = issue.id; selected = issue.index;
        root.classList.add('ka-editing');
        render({scroll:true,reset:true});
      },'ka-result'));
    }
  }

  function eventDialog(mode,link) {
    const isNew = mode !== 'edit';
    const isSub = mode === 'sub';
    const p = project();
    modal(isSub ? 'Nuovo ramo' : isNew ? 'Nuova automazione' : 'Nome e attivazione');
    const name = textInput(isNew ? '' : p.title);
    const id = textInput(isNew ? '' : active);
    const on = textInput(isNew ? defaults.on : rule().on);
    if (!isSub) {
      name.placeholder = 'Es. Pugno benedetto';
      body.append(field('Nome dell’automazione',name));
    } else body.append(node('p','Un ramo raccoglie altri passaggi che puoi richiamare da questa automazione.'));
    const suggested = [on.value,...commonEvents.filter(key => eventText(key) !== eventText(on.value))];
    const trigger = choice(suggested.map(key => [key,eventText(key)]),on.value,key => {
      if (key) on.value = key;
      else { details.open = true; on.value = ''; on.focus(); }
    });
    trigger.add(new Option('Altro momento…',''));
    const details = node('details',undefined,'ka-event-settings');
    details.open = advanced;
    details.append(node('summary','Impostazioni avanzate'),field('ID del programma',id),field('Codice dell’evento',on));
    body.append(field('Quando si attiva?',trigger),details);
    on.oninput = () => { trigger.value = suggested.includes(on.value) ? on.value : ''; };
    const list = node('datalist');
    list.id = 'ka-events';
    on.setAttribute('list',list.id);
    for (const key of suggested) list.append(new Option(eventText(key),key));
    details.append(list);
    loadArchive().then(({events}) => {
      if (list.isConnected) for (const e of events) if (!suggested.includes(e)) list.append(new Option(eventText(e),e));
    }).catch(fail);
    let custom = false;
    id.oninput = () => { custom = true; };
    if (isSub) {
      let n = p.manifest.rules.length;
      do { id.value = p.entry.slice(0,125) + '.ramo' + n++; } while (p.manifest.rules.some(r => r.id === id.value));
    }
    name.oninput = () => {
      if (isNew && !custom) {
        const key = 'custom.' + slug(name.value);
        id.value = validId(key) ? key : 'custom.automazione';
      }
    };
    if (mode === 'new') body.append(node('p','Poi aggiungi i passaggi in ordine e prova la bozza. Le modifiche restano in questo browser.'));
    const confirm = btn(isNew ? isSub ? 'Crea ramo' : 'Crea bozza' : 'Applica',guard(() => {
      const title = name.value.trim(), key = id.value.trim(), event = on.value.trim();
      if (!isSub && !title) { name.focus(); throw Error('Scegli un nome per l’automazione.'); }
      if (!validId(key) || !validId(event)) {
        details.open = true;
        (validId(key) ? on : id).focus();
        throw Error('ID ed evento iniziano con una lettera minuscola e non contengono spazi.');
      }
      if (mode === 'new') return openProject(emptyProject(title,key,event),null,true);
      if ((isSub || key !== active) && p.manifest.rules.some(x => x.id === key)) throw Error('ID programma già presente.');
      if (isSub && p.manifest.rules.length >= LIMITS.draftRules) throw Error('Limite dei programmi raggiunto.');
      close();
      change((r,project) => {
        if (isSub) {
          project.manifest.rules.push({id:key,on:event,steps:[]});
          if (link) {
            const args = r.steps[link.index].args;
            args[link.key] = link.multiple ? [...(args[link.key] ?? []),key] : key;
          }
        } else {
          project.title = title; r.on = event;
          renameRule(project,active,key);
        }
        active = key;
        selected = -1;
        insertAt = null;
      },{reset:true,scroll:true});
    }),'ka-primary');
    body.append(confirm);
    name.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) confirm.click(); };
    (isSub ? trigger : name).focus();
  }
  function trialDialog() {
    modal('Prepara la prova');
    let trial = structuredClone(project().trial);
    body.append(node('p','Imposta qui la situazione di partenza. Per decidere le risposte durante la prova, usa il simulatore.'));
    const form = node('div');
    function update() {
      form.replaceChildren(valueEditor({label:'Dati iniziali',key:'input',spec:{types:['object']},value:trial.input,
        onChange:value => {trial.input = value;update();}}));
    }
    update();
    const text = node('textarea');
    text.rows = 7; text.value = pretty({replies:trial.replies,iterations:trial.iterations});
    text.spellcheck = false;
    const details = node('details');
    details.append(node('summary','Risposte e destinatari in JSON'),text);
    body.append(form,details,btn('Applica',guard(() => {
      const raw = JSON.parse(text.value);
      trial = {...trial,replies:raw.replies ?? {},iterations:raw.iterations ?? {}};
      simulation({...project(),trial});
      close();
      change((_,p) => { p.trial = trial; });
    }),'ka-primary'));
  }

  async function fromArchive(id,row,trial) {
    const {library,rules} = await loadArchive();
    const sample = samples.get(id);
    return projectFrom({title:sample?.title ?? row?.title ?? library.get(id)?.title ?? id,
      entry:id,manifest:subset(rules,id),trial:trial ?? sample ?? {}});
  }
  async function openScenario(data,title) {
    if (astra?.returnFromTrial(data)) return;
    if (!data.draft) return openProject(await fromArchive(data.id,null,data));
    const p = project();
    const same = p.entry === data.id && JSON.stringify(p.manifest) === JSON.stringify(data.draft);
    if (same) {
      change((_,next) => {
        next.trial = structuredClone({input:data.input,replies:data.replies,iterations:data.iterations,
          ...(data.map && {map:data.map})});
      });
      return;
    }
    openProject(projectFrom({title:typeof title === 'string' && title.trim() ? title : data.id,
      entry:data.id,manifest:data.draft,trial:data}));
  }
  function libraryDialog() {
    modal('Apri automazione');
    const filter = textInput('');
    filter.placeholder = 'Cerca una bozza, una capacità o un evento…';
    filter.type = 'search';
    filter.setAttribute('aria-label','Cerca automazione');
    const year = choice([['','Tutte le edizioni'],['2014','2014'],['2024','2024']],'');
    year.setAttribute('aria-label','Edizione');
    const bar = node('div',undefined,'ka-section');
    bar.append(filter,year);
    const results = node('div',undefined,'ka-results');
    const tabs = node('div',undefined,'ka-library-tabs');
    let library, max = 40, section = 'all';
    const buttons = new Map();
    for (const [key,label] of [['all','Tutto'],['drafts','Le mie bozze'],['examples','Esempi'],['library','Libreria']]) {
      const tab = btn(label,() => {
        section = key;
        for (const [k,b] of buttons) b.setAttribute('aria-pressed',String(k === key));
        year.hidden = key === 'drafts' || key === 'examples';
        if (year.hidden) year.value = '';
        filter.oninput();
      });
      tab.setAttribute('aria-pressed',String(key === section));
      buttons.set(key,tab);
      tabs.append(tab);
    }
    body.append(tabs,bar,results,action('Apri da un file',() => $('file').click(),'file-import'));
    const row = (title,details,select) => {
      const button = btn('',guard(select),'ka-result');
      button.append(node('strong',title),node('span',details));
      results.append(button);
    };
    function list() {
      results.replaceChildren();
      const query = filter.value.trim();
      const show = key => section === key || section === 'all';
      const drafts = !year.value && show('drafts') ? store?.list().filter(v =>
        (v.title + ' ' + v.entry).toLowerCase().includes(query.toLowerCase())) ?? [] : [];
      if (drafts.length) {
        if (section === 'all') results.append(node('h4','Le mie bozze'));
        for (const saved of drafts) row(saved.title,(advanced ? saved.entry + ' · ' : '') +
          'Salvata il ' + new Date(saved.updated).toLocaleString('it-IT'),() => {
          const loaded = store.load(saved.id);
          if (!loaded) throw Error('La bozza non è più disponibile.');
          openProject(loaded.project,loaded);
        });
      }
      const local = localExamples.filter(p => [p.title,p.entry,...p.manifest.rules.flatMap(r => r.steps.map(s => s.op))]
        .join(' ').toLowerCase().includes(query.toLowerCase()));
      if (local.length && !year.value && show('examples')) {
        if (section === 'all') results.append(node('h4','Esempi pronti da provare'));
        for (const sample of local) row(sample.title,'Con dati di prova' + (advanced ? ' · ' + sample.entry : ''),
          () => openProject(projectFrom(sample)));
      }
      if (section === 'drafts') {
        if (!drafts.length) results.append(node('p',query ? 'Nessuna bozza corrisponde alla ricerca.' : 'Qui troverai le bozze salvate in questo browser.'));
        return;
      }
      if (section === 'all') results.append(node('h4','Libreria Khuzoe'));
      if (!library) { results.append(node('p','Caricamento della libreria…')); return; }
      const rows = section === 'examples'
        ? examples.filter(item => [item.title,item.subtitle,item.description,item.id].join(' ').toLowerCase().includes(query.toLowerCase()))
        : library.search(query,{edition:year.value,limit:max+1});
      if (!rows.length && (section === 'library' || year.value || (!local.length && !drafts.length)))
        results.append(node('p','Nessuna automazione trovata. Prova con un altro nome.'));
      for (const item of rows.slice(0,max)) {
        const subtitle = [item.subtitle?.replace('Programma condiviso','Azione condivisa').replace('Programma','Azione'),
          item.partial ? 'Copertura parziale' : '',advanced ? item.id : ''].filter(Boolean).join(' · ');
        row(item.title,subtitle,async () => {
          const p = await fromArchive(item.id,item);
          if (results.isConnected && dialog.open) openProject(p);
        });
      }
      if (rows.length > max) results.append(btn('Mostra altri',() => {
        const top = results.scrollTop; max += 40; list(); results.scrollTop = top;
      },'ka-link'));
    }
    list();
    loadArchive().then(data => { library = data.library; if (results.isConnected) list(); }).catch(fail);
    filter.oninput = year.onchange = () => { max = 40; list(); results.scrollTop = 0; };
    filter.focus();
  }
  function download(value,suffix) {
    const a = node('a');
    a.href = URL.createObjectURL(new Blob([pretty(value)],{type:'application/json'}));
    a.download = (slug(project().title) || 'automazione') + '-' + suffix + '.json';
    document.body.append(a);
    a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href),30000);
    close();
  }
  function actions() {
    modal('Azioni della bozza');
    const p = project();
    body.append(action('Duplica automazione',() => openProject(duplicateProject(p),null,true),'copy'),
      action('Cambia nome o attivazione',() => eventDialog('edit'),'pen'),
      action('Apri da un file',() => $('file').click(),'file-import'),
      action('Scarica bozza con dati di prova',() => download(p,'bozza'),'file-export'));
    if (advanced) {
      const out = action('Esporta manifesto SDK',() => download(exportManifest(p),'manifesto'),'code');
      out.disabled = !!errors.length;
      body.append(action('Dati della prova',trialDialog,'flask'),
        action('Crea un ramo',() => eventDialog('sub'),'code-branch'),out);
    }
    if (p.manifest.rules.length > 1) {
      const entry = choice(p.manifest.rules.map(r => [r.id,partLabel(r.id)]),p.entry,key => {
        close();
        change((_,next) => {next.entry = key;});
      });
      body.append(field('Da dove inizia la prova?',entry));
    }
    if (active !== p.entry) body.append(action('Rimuovi il ramo selezionato',() => {
      const links = p.manifest.rules.filter(r => r.id !== active && r.steps.some(s =>
        s.args?.program === active || s.args?.programs?.includes(active)));
      if (links.length) throw Error('Prima rimuovi il collegamento in ' + partLabel(links[0].id));
      close();
      change((_,next) => {
        next.manifest.rules = next.manifest.rules.filter(r => r.id !== active);
        active = next.entry; selected = -1;
      });
    },'trash'));
    body.append(node('p','Ogni modifica viene salvata in questo browser. Le automazioni della libreria rimangono invariate.'));
  }
  $('file').onchange = guard(async () => {
    const file = $('file').files[0];
    $('file').value = '';
    if (!file) return;
    if (file.size > 4*LIMITS.characters) throw Error('File troppo grande.');
    const data = JSON.parse(await file.text());
    if (data.format === FORMAT) openProject(readProject(data),null,true);
    else if (data.version === 1 && Array.isArray(data.rules) && data.rules.length) {
      checkManifest(data);
      openProject(projectFrom({title:file.name.replace(/\.json$/i,''),entry:data.rules[0].id,manifest:data}),null,true);
    } else {
      await openScenario(readScenario(data.scenario ?? data));
      close();
    }
  });
  $('close').onclick = close;
  $('simple').onclick = () => setAdvanced(false);
  $('advanced').onclick = () => setAdvanced(true);
  $('title').onclick = () => eventDialog('edit');
  $('new').onclick = () => eventDialog('new');
  $('more').onclick = actions;
  $('open').onclick = guard(libraryDialog);
  $('valid').onclick = problems;
  $('save').onclick = () => { if (save()) notice('Bozza salvata in questo browser.'); };
  $('undo').onclick = () => restore('undo');
  $('redo').onclick = () => restore('redo');
  $('test').onclick = guard(() => simulate(simulation(project()),project().title));
  $('rule').onchange = () => openRule($('rule').value);
  $('palette-close').onclick = () => root.classList.remove('ka-picking');
  $('inspector-close').onclick = () => root.classList.remove('ka-editing');
  $('add').onclick = () => chooseSlot(selected+1);
  $('kind').replaceChildren(...categories.map(([id,label]) => new Option(label,id)));
  $('query').oninput = $('kind').onchange = () => {palettes = 60; palette(); $('choices').scrollTop = 0;};
  scope.listen(document,'keydown',e => {
    if ($('editor').hidden || dialog.open || $('assistant').open || e.target.closest('input,textarea,select,[contenteditable]')) return;
    if (e.key === 'Escape') root.classList.remove('ka-picking','ka-editing');
    if ((e.ctrlKey || e.metaKey) && ['z','y'].includes(e.key.toLowerCase())) {
      e.preventDefault(); restore(e.shiftKey || e.key.toLowerCase() === 'y' ? 'redo' : 'undo');
    }
  });
  let latest;
  try {
    store = draftStore(localStorage,campaign);
    const requested = new URLSearchParams(globalThis.location?.search).get('bozza');
    latest = requested ? store.load(requested) : store.latest();
    if (requested && !latest) notice('Bozza non trovata in questo browser e in questa campagna. Le altre bozze sono disponibili in Apri.',true);
  }
  catch { notice('Impossibile riprendere la bozza più recente. Le altre copie restano disponibili in Apri.',true); }
  if (latest) openProject(latest.project,latest);
  else {
    try { openProject(await fromArchive('recipe.medic')); }
    catch (e) {
      if (!isLive()) return;
      openProject(emptyProject(defaults.name,'custom.nuova',defaults.on));
      fail(e);
    }
  }
  if (isLive()) {
    palette();
    astra = mountAstra({$,app,scope,loadArchive,simulate,
      current:() => ({project:project(),rule:rule(),selected,advanced}),
      apply:(mode,next) => {
        if (mode === 'create') openProject(next,null,true);
        else {
          change((_,p) => { p.manifest = next.manifest; },{reset:true,scroll:true});
        }
        if (!unsaved) notice(mode === 'create' ? 'Nuova bozza salvata in locale.' : 'Modifica applicata. Puoi annullarla con Ctrl+Z.');
      }
    });
  }
  return {insert,openScenario,unsaved:() => unsaved};
}
