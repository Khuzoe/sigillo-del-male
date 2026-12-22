import { mkdirSync, writeFileSync } from 'node:fs';
import { catalog, contractFor } from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import { blockText } from '../../assets/js/shared/khuzoe-blocks/game-text.mjs';

const escape = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const kinds = {read:'Verifiche',choice:'Scelte',roll:'Tiri',write:'Effetti e modifiche',control:'Sequenze',notify:'Messaggi',
  instructions:'Regole',operators:'Calcoli e confronti'};
const practice = {
  'counter.streak':'Conta i colpi di fila contro la stessa creatura in un turno. Se manchi, ricominci da zero. Se cambi bersaglio, il primo colpo sul nuovo bersaglio apre una nuova serie.',
  'counter.advance':'Somma i colpi a segno sullo stesso bersaglio durante il turno. Un mancato o un colpo contro un altro bersaglio non azzera il conteggio.',
  'reaction.offer':'Chiede a chi possiede la capacità se vuole usare la reazione. Puoi scegliere cosa far succedere se accetta o rinuncia.',
  'dice.roll':'Tira uno o più dadi e conserva il totale. Puoi usarlo come quantità di danni, di cure o come bonus in un passaggio successivo.',
  'range.check':'Verifica che il bersaglio sia abbastanza vicino. Aggiungi un controllo per fermare l’azione quando è fuori portata.',
  'attack.roll':'Risolvi un attacco e usa il suo esito per distinguere un colpo normale, un critico e un mancato.',
  'save.roll':'Scegli una caratteristica e la difficoltà del tiro. Puoi applicare una condizione soltanto se il bersaglio fallisce.',
  'damage.apply':'Applica i danni al bersaglio. Puoi scegliere il tipo e usare il risultato di un tiro precedente.',
  'condition.apply':'Assegna una condizione, per esempio Prono, al destinatario della capacità.',
  'hp.give':'Ripristina punti ferita o concedi punti ferita temporanei in base al tipo di cura.',
  'effect.apply':'Aggiungi un effetto e definisci su chi agisce, quanto dura e cosa cambia.',
  guard:'Se la condizione è soddisfatta, passa all’azione successiva. Altrimenti la sequenza termina qui.',
  set:'Conserva una quantità o una scelta per riutilizzarla in seguito.',
  return:'Chiudi questa sequenza e comunica il risultato ai passaggi che lo aspettano.'
};
const hint = p => [p.types.join(' | '),p.unit,
  p.minimum != null && '≥ ' + p.minimum,p.exclusiveMinimum != null && '> ' + p.exclusiveMinimum,
  p.maximum != null && '≤ ' + p.maximum,p.minItems && 'almeno ' + p.minItems + ' voci',
  p.enum?.join(' / '),p.format,p.pattern].filter(Boolean).map(escape).join(' · ');
function row(kind,id,label,description,detail,link = '') {
  const name = kind === 'operators' ? label : blockText(id);
  return '<details data-kind="' + kind + '" data-id="' + escape(id) + '"><summary><b>' + escape(name) +
    '</b><small>' + kinds[kind] + '</small></summary><section><p>' +
    escape(practice[id] ?? description) + '</p>' + link +
    '<details class="advanced"><summary>Dettagli tecnici</summary><code>' + escape(id) + '</code> · ' + escape(label) +
    (practice[id] ? '<p>' + escape(description) + '</p>' : '') + detail + '</details></section></details>';
}
function operation(entry) {
  const {id,kind,label,description,variants} = entry;
  const list = variants.map(v => {
    const rule = contractFor(id,v.fields);
    const fields = Object.entries(rule.parameters).map(([key,p]) =>
      '<li><code>' + escape(key) + '</code> ' + escape(p.label) + ' <em>' + hint(p) + '</em></li>').join('');
    const paths = rule.resultPaths ? '<p>Campi letti dai programmi · ' + escape(rule.resultPaths.join(', ')) + '</p>' : '';
    return '<article>' + (fields ? '<ul>' + fields + '</ul>' : 'Nessun parametro') +
      '<div>Restituisce <code>' + escape(rule.returns.join(' | ')) + '</code></div>' + paths +
      '<details><summary>Contratto JSON</summary><pre>' + escape(JSON.stringify(rule,null,2)) + '</pre></details></article>';
  });
  const compensation = entry.compensation ? '<p>Rimborso con ' + escape(entry.compensation) +
    ' · Conferma con ' + escape(entry.confirmation) + '</p>' : '';
  const link = '<a href="./simulatore.html?blocco=' + encodeURIComponent(id) + '">Apri nel simulatore →</a>';
  return row(kind,id,label,description,compensation + list.join(''),link);
}
const {operations,operators,instructions} = catalog;
const rows = operations.map(operation);
for (const kind of ['instructions','operators']) for (const item of catalog[kind])
  rows.push(row(kind,item.id,item.label,item.description,'<pre>' + escape(JSON.stringify(item,null,2)) + '</pre>'));

// L'indice di ricerca viene costruito prima dei comandi riservati alla wiki.
function enhanceWikiCatalog() {
  if (new URLSearchParams(location.search).get('wiki') !== '1' ||
      !['http:','https:'].includes(location.protocol)) return;
  const wiki = window.parent;
  try { if (wiki === window || wiki.location.origin !== location.origin) return; }
  catch { return; }
  document.body.classList.add('in-wiki');
  document.querySelector('nav > a').remove();
  function action(label,type,op) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click',() => wiki.postMessage({type,op},location.origin));
    return button;
  }
  for (const row of document.querySelectorAll('main>details')) {
    if (row.dataset.kind === 'operators') continue;
    const section = row.querySelector('section');
    section.querySelector('a')?.remove();
    const controls = document.createElement('div');
    controls.className = 'commands';
    controls.append(action('Aggiungi all’editor','khuzoe:add',row.dataset.id),
      action('Apri nel simulatore','khuzoe:lookup',row.dataset.id));
    section.querySelector('p').after(controls);
  }
}
const html = [
'<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
'<title>Khuzoe · Catalogo dei blocchi</title><style>',
'*{box-sizing:border-box}html{background:#100e11;color:#f8ecda;font:16px/1.5 system-ui;color-scheme:dark}',
'body{margin:0 auto;padding:36px 5vw 12vh;max-width:1180px;background:radial-gradient(ellipse at 30% 0,#661a3040,transparent 36rem)}',
'h1{font:500 clamp(32px,5vw,56px)/1.1 Georgia,serif;margin:10px 0}header small{letter-spacing:.18em;color:#e5c28a}',
'nav{position:sticky;top:0;background:#100e11f7;padding:14px 0;display:flex;align-items:center;gap:12px;flex-wrap:wrap;border-bottom:1px solid #e5c28a55}',
'input,select{padding:10px 12px;color:inherit;background:#20171c;border:1px solid #e5c28a55;border-radius:6px;font:inherit;max-width:100%}',
'input{flex:1 1 270px}summary{cursor:pointer;padding:14px 6px}summary::marker{color:#e5c28a}summary:hover,b{color:#f8ecda}',
'main>details{border-bottom:1px solid #e5c28a33}main>details[open]{background:#20171c}main summary:hover{background:#e5c28a0f}',
'main summary small{float:right}small,em,p,output{color:#cbb9b0}code{color:#e5c28a;font-size:14px;overflow-wrap:anywhere}',
'summary code{margin-left:1em}section{padding:0 22px 10px}p{margin:0 0 16px}article{padding:12px 0;border-top:1px solid #e5c28a33}',
'ul{margin:0 0 12px;padding:0;list-style:none}li{overflow-wrap:anywhere}li code{display:inline-block;min-width:120px}em{font-size:.88em;margin-left:.5em}',
'pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px;background:#100e11;padding:12px}article summary{font-size:.85em;color:#cbb9b0}',
'@media(max-width:850px){summary code,main summary small{display:block;float:none;margin-left:18px}li code{min-width:0}}',
'a{display:inline-block;margin-bottom:12px;color:#e5c28a;text-decoration:none;font-size:14px}a:hover{text-decoration:underline}',
'body.in-wiki{max-width:1280px;padding:12px clamp(14px,2.4vw,36px) 40px;font-size:14px;background:none}',
'.in-wiki h1,.in-wiki header small{display:none}.in-wiki header p{margin:0;font-size:13px}.in-wiki summary{padding:10px 6px}',
'.in-wiki nav{gap:9px;padding:11px 0}.in-wiki nav input,.in-wiki nav select{padding:7px 10px}.in-wiki nav output{font-size:13px}',
'.commands{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px}.commands button{font:600 13px system-ui;cursor:pointer;padding:9px 13px;border-radius:6px;border:1px solid #e5c28a66;background:transparent;color:#e5c28a}',
'.commands button:first-child{background:#e5c28a;color:#271a13}.commands button:hover{border-color:#e5c28a;filter:brightness(1.13)}',
'@media(max-width:550px){.in-wiki nav input{flex-basis:100%}.in-wiki nav select{flex:1}.in-wiki section{padding:0 12px 10px}}',
'main>details>summary{display:flex;align-items:center;gap:12px;line-height:1.35}main>details>summary::before{content:"›";font-size:20px;color:#dab373}main>details[open]>summary:before{transform:rotate(90deg)}',
'main>details>summary small{margin-left:auto;text-align:right;font-size:12px}main>details>summary b{font-weight:550}.advanced{border-top:1px solid #e5c28a24;margin-top:8px}.advanced>summary{color:#bfaeac;font-size:13px}.advanced>p{margin-top:8px}',
'nav{z-index:1}.quick{flex-basis:100%;display:flex;gap:6px;flex-wrap:wrap}.quick button{color:#e8c38b;background:#291e2199;border:1px solid #634840;border-radius:20px;font:inherit;font-size:13px;padding:4px 12px;cursor:pointer}.quick button:hover,.quick button[aria-pressed=true]{color:#1f1313;background:#e8c38b}',
'</style><header><small>KHUZOE · SDK ' + escape(catalog.moduleVersion) + '</small><h1>Catalogo dei blocchi</h1>',
'<p>Cerca ciò che vuoi fare. Apri un passaggio per capire come usarlo.</p></header>',
'<nav><input type="search" aria-label="Cerca nel catalogo" placeholder="Cerca cure, danni, reazioni…">',
'<select aria-label="Tipo di blocco"><option value="">Tutti i tipi</option>',
...Object.entries(kinds).map(([key,name]) => '<option value="' + key + '">' + name + '</option>'),
'</select><output aria-live="polite"></output><a style="margin:0" href="./simulatore.html">Apri simulatore →</a>',
'<div class="quick">' + [['dann','Danni'],['ferita','Cure e PF'],['tiro salvezza','Tiri salvezza'],['condizion','Condizioni'],['reazion','Reazioni'],['colpi','Colpi']].map(([q,label]) =>
  '<button data-find="' + q + '">' + label + '</button>').join('') + '</div></nav><main>', ...rows, '</main>',
'<script>',
'const input=document.querySelector("input"),select=document.querySelector("select"),output=document.querySelector("output");',
'const normalize=s=>s.toLowerCase().normalize("NFD").replace(/\\p{M}/gu,"");',
'const records=Array.from(document.querySelectorAll("main>details"),el=>[el,normalize(el.textContent)]);',
'const quick=document.querySelectorAll(".quick button");for(const b of quick)b.onclick=()=>{input.value=input.value===b.dataset.find?"":b.dataset.find;select.value="";filter();window.scrollTo(0,0)};',
'function filter(){const terms=normalize(input.value).trim().split(/\\s+/);let count=0;',
'for(const [el,text] of records){el.hidden=Boolean(select.value&&select.value!==el.dataset.kind)||!terms.every(t=>text.includes(t));if(!el.hidden) count++}',
'for(const b of quick)b.setAttribute("aria-pressed",String(input.value===b.dataset.find));output.textContent=count===1?"1 voce":count+" voci"}',
'input.addEventListener("input",filter);select.addEventListener("change",filter);filter();',
'(' + enhanceWikiCatalog.toString() + ')();',
'</script></html>'
].join('\n');
const output = new URL(process.argv.includes('--web')
  ? '../../assets/khuzoe-blocks/' + catalog.moduleVersion + '/'
  : '../../output/khuzoe-blocks/',import.meta.url);
mkdirSync(output,{recursive:true});
writeFileSync(new URL('catalogo.html',output),html);
