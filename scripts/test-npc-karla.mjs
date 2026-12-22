// Prove senza rete. Nessun dato di gioco o identificativo reale.
import test from 'node:test';
import assert from 'node:assert/strict';
import {SDK} from '../assets/js/shared/khuzoe-blocks/binding.mjs';
import {npcConnection} from '../assets/js/shared/khuzoe-blocks/editor/npc-connection.mjs';
import {approvals,createAnalysis,generateRows,reuse,readyForBatch,review} from '../assets/js/shared/khuzoe-blocks/editor/npc-session.mjs';
import {envelope} from '../assets/js/shared/khuzoe-blocks/editor/astra-contract.mjs';
import {setupText} from '../assets/js/shared/khuzoe-blocks/editor/npc-panel.mjs';

const archive={manifest:{version:1,rules:[]},directory:{version:1,rows:[]}};
test('Anteprima di effetti, usi e durata per il DM',()=>{
  assert.equal(setupText('Effetto · system.abilities.dex.proficient upgrade 1'),'Competenza nei TS su Destrezza');
  assert.equal(setupText('Effetto · system.skills.prc.bonuses.passive add 5'),'Percezione passiva · +5');
  assert.equal(setupText('Usi · 1 · sr'),'Usi · 1 · recupero al riposo breve');
  assert.equal(setupText('Durata · 8 hour · concentrazione'),'Durata · 8 ore · concentrazione');
});
const item=(itemId,name,activities={},fields={})=>({itemId,transferId:'ref-'+itemId,type:'feat',name,definition:{activities,...fields}});
const attack={type:'attack',activation:{type:'action'},consumption:{targets:[],spellSlot:true}};
const offer={version:1,sdk:SDK,type:'feat',identifier:'second-wind',edition:'2014',changes:['Usi · 1 · sr']};
function karla(){
  return {actorId:'prova',actorType:'npc',worldId:'prova',revision:4,name:'Karla Von T',permissions:{isEditor:true,canEdit:true},
    definition:{editor:{automation:{program:1,sdk:SDK,programRevision:2,composition:1,catalog:4}},resources:{legres:{max:3}},items:[
      item('passiva','Resistenza leggendaria',{}, {description:'Quando fallisce un tiro salvezza può scegliere di superarlo.'}),
      item('presa','Presa Vampirica',{afferra:attack},{programManaged:true}),
      item('morso','Morso',{morde:attack}),
      item('multi','Multiattacco',{interna:{type:'utility',hidden:true},lancia:{type:'utility'}},
        {description:'Karla effettua due attacchi, solo uno dei quali può essere un attacco con morso.'}),
      item('charme','Charme',{seduce:{type:'save'}},{description:'Un bersaglio effettua un tiro salvezza su Saggezza.'}),
      item('rigenera','Rigenerazione',{}, {description:'Karla recupera 20 punti ferita a inizio turno se ha almeno 1 PF e non si trova alla luce solare o in acqua corrente. Se subisce danni radiosi o danni da acqua santa la capacità non si attiva al turno successivo.'}),
      ...['Figli della notte','Mutaforma','Fuga nella nebbia','Debolezze del vampiro','Muoversi','Azioni leggendarie'].map((name,n)=>item('altra'+n,name))
    ]}};
}
function run(actor=karla()){
  const data=new Map(),storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const analysis=createAnalysis(actor,archive);
  const store=approvals(storage,'prova',analysis.sheet);
  const rows=Object.fromEntries(analysis.rows.map(r=>[r.ability.itemId,r]));
  let current=actor;
  const fresh=structuredClone(actor); fresh.revision++;
  const sent=[];
  const bridge={current:()=>current,active:()=>true,campaign:()=>'prova',accept(doc,cmd){current={...doc,sync:{commands:cmd?[cmd]:[]}};}};
  const app={auth:{getToken:()=>'locale'},api:{get:async()=>({data:fresh}),post:async(url,body)=>{
    assert.equal(body.npcLink,1);assert.equal(body.patches.length,1);
    sent.push(body);return {command:{...structuredClone(body),id:'unica',status:'pending'}};
  }}};
  const connection=npcConnection({actor,app,campaign:'prova',bridge});
  const restore=doc=>{
    const a=createAnalysis(doc,archive);
    const s=approvals(storage,'prova',a.sheet);
    a.rows.forEach(r=>s.restore(r));
    return Object.fromEntries(a.rows.map(r=>[r.ability.itemId,r]));
  };
  return {analysis,rows,store,fresh,bridge,sent,restore,...connection};
}
test('Karla · riconoscimento, persistenza e invio di una sola resistenza dopo conferma',async()=>{
  const {analysis,rows,store,send,restore,inspect,bridge,sent,fresh}=run();
  assert.equal(analysis.rows.length,12);
  assert.equal(rows.presa.status,'existing');
  assert.equal(rows.passiva.composition.rules[0].action,'legendary');
  assert.equal(rows.rigenera.composition.rules[0].amount,'20');
  assert.equal(readyForBatch(rows.passiva),false);
  assert.equal(readyForBatch(rows.presa),false);
  assert.doesNotThrow(()=>review(analysis.rows));
  await assert.rejects(send(rows.passiva),/Approva/);
  assert.equal(sent.length,0);
  store.approve(rows.passiva);store.approve(rows.rigenera);
  assert.equal(restore(fresh).passiva.saved,rows.passiva.saved);
  assert.equal((await send(rows.passiva)).state,'queued');
  await assert.rejects(send(rows.passiva));
  assert.equal(sent.length,1);
  const patch=sent[0].patches[0];
  assert.equal(patch.path,'flags.khuzoe-automations.composition');
  assert.equal(patch.value.rules[0].event,'incoming');
  fresh.definition.items[0].definition.flags={'khuzoe-automations':{composition:patch.value}};
  bridge.accept(fresh);
  assert.equal(inspect(rows.passiva).state,'connected');
  assert.equal(restore(fresh).rigenera.saved,rows.rigenera.saved);
  assert.equal(restore(fresh).passiva.status,'existing');
});
test('Niente resistenza senza riserva e niente multiattacco dopo cambio di attacco',async()=>{
  const c=run();
  c.store.approve(c.rows.passiva);
  c.fresh.definition.resources.legres.max=0;
  await assert.rejects(c.send(c.rows.passiva),/usi/);
  c.fresh.definition.resources.legres.max=3;
  const r=c.rows.multi;
  assert.equal(r.status,'compare');
  assert.equal(r.candidates.length,3);
  reuse(r,r.candidates[0]);c.store.approve(r);
  const bound=c.inspect(r).selected.value;
  assert.equal(bound.rules[0].activity,'lancia');
  assert.match(bound.rules[0].kind,/^(presa:afferra|morso:morde)$/);
  c.fresh.definition.items[1].definition.activities={sostituita:attack};
  await assert.rejects(c.send(r),/cambiati/);
  const restored=c.restore(c.fresh).multi;
  assert.ok(!restored.saved);assert.match(restored.warning,/cambiati/);
  assert.equal(c.sent.length,0);
});
test('Charme assistito · separa le istruzioni manuali dal programma eseguibile',async()=>{
  const c=run(),r=c.rows.charme;
  const manual=['Il DM propone un altro tiro dopo un atto ostile.'];
  await generateRows({analysis:c.analysis,rows:[r,c.rows.presa],archive,signal:new AbortController().signal,ask:async request=>{
    assert.doesNotMatch(JSON.stringify(request),/ref-charme|:afferra|:morde|seduce/);
    return envelope({status:'proposal',title:'Charme',summary:'Applica la condizione.',notes:[],manual,trial:null,
      rules:[{id:'custom.charme',on:'save.failed',steps:[{op:'effect.apply',args:{seconds:86400,statuses:['charmed']}}]}]});
  }});
  assert.equal(r.status,'generated',r.error);
  const legacy=structuredClone(c.fresh);
  delete legacy.definition.editor.automation.programRevision;
  const extended={...r,project:structuredClone(r.project)};
  extended.project.manifest.rules[0].steps[0].op='effect.add';
  extended.project.manifest.rules[0].steps[0].args.expiry=['turnEnd'];
  assert.equal(c.inspect(extended,c.fresh).state,'ready',c.inspect(extended,c.fresh).text);
  assert.match(c.inspect(extended,legacy).text,/Aggiorna/);
  assert.equal(c.sent.length,0);c.store.approve(r);
  assert.deepEqual(c.restore(c.fresh).charme.manual,manual);
  const choice=c.inspect(r).selected;
  await c.send(r);c.store.remember(r,choice);
  assert.equal(c.sent[0].patches[0].value.activity,'seduce');
  assert.doesNotMatch(JSON.stringify(c.sent),/atto ostile/);
  const target=c.fresh.definition.items.find(i=>i.itemId==='charme');
  target.definition.flags={'khuzoe-automations':{program:structuredClone(choice.value)}};
  assert.deepEqual(c.restore(c.fresh).charme.manual,manual);
  target.definition.flags['khuzoe-automations'].program.manifest.rules[0].steps[0].args.seconds=120;
  assert.deepEqual(c.restore(c.fresh).charme.manual,[]);
});
test('Profilo proposto da Foundry · invio della sola offerta, conferma e conflitto su modifiche',async()=>{
  const actor=karla();
  actor.definition.items.push(item('profilo','Second Wind',{}, {khuzoeProfile:{state:'setup',offer,message:'Aggiunta di usi'}}));
  for(const stale of [false,true]){
    const c=run(actor),r=c.rows.profilo;
    assert.equal(c.inspect(r).state,'ready');
    c.store.approve(r);
    assert.deepEqual(c.restore(c.fresh).profilo.setup,offer);
    if(stale){
      c.fresh.definition.items.at(-1).definition.khuzoeProfile.offer.changes=['Usi · 2'];
      await assert.rejects(c.send(r));assert.equal(c.sent.length,0);
    }else{
      await c.send(r);
      const p=c.sent[0].patches[0];assert.equal(p.path,'flags.khuzoe-automations.profileSetup');assert.deepEqual(p.value,offer);
      Object.assign(c.fresh.definition.items.at(-1).definition,{flags:{'khuzoe-automations':{profileSetup:offer}},programManaged:true,khuzoeProfile:{state:'managed'}});
      c.bridge.accept(c.fresh);assert.equal(c.inspect(r).state,'connected');
    }
  }
});
test('Talento con scelta · nessuna preselezione e conferma della sola caratteristica approvata',async()=>{
  const actor=karla();
  const choices=['str','dex'].map(choice=>({label:choice,offer:{...offer,identifier:'resilient',choice,changes:[choice]}}));
  actor.definition.items.push(item('scelta','Resilient',{}, {khuzoeProfile:{state:'setup',choices,message:'Scegli'}}));
  const c=run(actor),r=c.rows.scelta;
  assert.equal(r.status,'compare');assert.equal(readyForBatch(r),false);
  assert.throws(()=>c.store.approve(r));
  reuse(r,r.candidates[1]);c.store.approve(r);
  assert.equal(c.restore(c.fresh).scelta.setup.choice,'dex');
  await c.send(r);
  assert.deepEqual(c.sent[0].patches[0].value,choices[1].offer);
});
