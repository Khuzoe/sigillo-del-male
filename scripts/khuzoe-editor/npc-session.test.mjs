import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {catalog} from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import {createAnalysis,generateRows,acceptTrial,tryProject,approvals,readyForBatch,reuse} from '../../assets/js/shared/khuzoe-blocks/editor/npc-session.mjs';
import {simulation} from '../../assets/js/shared/khuzoe-blocks/editor/model.mjs';
import {envelope} from '../../assets/js/shared/khuzoe-blocks/editor/astra-contract.mjs';
import {draftStore} from '../../assets/js/shared/khuzoe-blocks/editor/drafts.mjs';
import {examples} from '../../assets/js/shared/khuzoe-blocks/simulator/examples.mjs';
import {createLibrary} from '../../assets/js/shared/khuzoe-blocks/simulator/library.mjs';

const read = name => JSON.parse(readFileSync(new URL('../../output/khuzoe-blocks/'+catalog.moduleVersion+'/'+name+'.json',import.meta.url),'utf8'));
const manifest=read('manifest'),directory=read('directory');
const archive={manifest,directory,examples,library:createLibrary({manifest,directory,examples}),rules:new Map(manifest.rules.map(r=>[r.id,r]))};
const example=()=>({type:'npc',name:'Idra di Cenere',_id:'a012',worldId:'vulcano',items:[
  {type:'spell',name:'Palla di fuoco',system:{level:3,source:{rules:'2024'}}},
  {type:'feat',name:'Morsa di cenere',system:{description:{value:'Infligge 8 danni da fuoco.'}}},
  {type:'feat',name:'Brina solare',system:{description:{value:'Il nemico cade prono.'}}},
  {type:'feat',name:'Risposta al gelo',flags:{'khuzoe-automations':{composition:{rules:[{id:'esiste'}]}}}},
  {type:'feat',name:'Ali di polvere'}
]});
const analyze = (actor=example()) => createAnalysis(actor,archive);
const proposal = () => envelope({status:'proposal',title:'Morsa',summary:'Applica 8 danni.',notes:[],trial:null,
  rules:[{id:'test.morsa',on:'activity.use',steps:[{op:'damage.apply',args:{amount:8,type:'fire'}}]}]});
const clarify = (status='question') => envelope({status,title:'',summary:'La CD?',notes:[],rules:[],trial:null});
const run = (analysis,rows,ask,controller=new AbortController()) => generateRows({analysis,rows,archive,ask,signal:controller.signal});

test('la revisione distingue proposte, capacità esistenti e nomi senza dati e prova il catalogo',async()=>{
  const actor=example(),before=structuredClone(actor);
  const a=analyze(actor);
  assert.deepEqual(a.rows.map(r=>r.status),['catalog','missing','missing','existing','question']);
  assert.deepEqual(a.rows.filter(r=>r.selected&&readyForBatch(r)),a.rows.slice(1,3));
  const preview=await tryProject(a.rows[0].project);
  assert.equal(preview.state,'done');
  assert.equal(preview.lines.filter(s=>s.includes('Tiro salvezza')).length,3);
  const row=a.rows[0], plan=simulation(row.project);
  assert.throws(()=>acceptTrial(row,{...plan,id:'altro'}),/altra automazione/);
  acceptTrial(row,{...plan,input:{...plan.input,dc:19}});
  assert.equal(row.project.trial.input.dc,19);
  assert.deepEqual(actor,before);
});

test('una proposta per capacità, nessun invio delle già configurate e chiarimento isolato',async()=>{
  const a=analyze(), [,bite,ice,configured]=a.rows;
  const calls=[];
  await run(a,[bite,bite,configured,ice],async request=>{
    calls.push(request);
    return calls.length===1 ? proposal() : clarify();
  });
  assert.equal(calls.length,2);
  assert.equal(bite.status,'generated',bite.error);
  assert.equal(ice.status,'question',ice.error);
  assert.equal(configured.status,'existing');
  assert.match(calls[0].instruction,/Morsa di cenere/);
  assert.equal(calls[1].previous,null);
  ice.extra='CD 18';
  let request;
  await run(a,[ice],async r=>{request=r;return clarify('unsupported');});
  assert.equal(request.previous.status,'question');
  assert.match(request.instruction,/CD 18/);
  assert.equal(ice.status,'error');
  assert.match(ice.error,/catalogo incompleta/);
  await run(a,[ice],async()=>({...clarify('unsupported'),catalogReviewed:true}));
  assert.equal(ice.status,'unsupported');
  const prior=bite.project;
  await run(a,[bite],async()=>{const res=proposal();res.answer.rules[0].steps[0].op='omesso';return res;});
  assert.ok(bite.error);
  assert.equal(bite.project,prior);
});

test('interrompere o esaurire il budget evita gli invii successivi',async()=>{
  for (const stop of ['cancel','quota']) {
    const a=analyze(),controller=new AbortController();
    let count=0;
    await run(a,a.rows.slice(1,3),async()=>{
      count++;
      if (stop==='quota') throw Error('Budget superato');
      controller.abort();
      return proposal();
    },controller);
    assert.equal(count,1);
    assert.equal(a.rows[1].status,stop==='cancel'?'missing':'error');
    assert.equal(a.rows[2].status,'missing');
  }
});

test('approvazione separata per campagna e mondo, conserva la bozza aperta e segnala schede modificate',()=>{
  const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
  const a=analyze(), [r]=a.rows;
  const drafts=draftStore(storage,'prima'),editing=drafts.save(r.project);
  const s=approvals(storage,'prima',a.sheet);
  assert.throws(()=>s.approve(a.rows[1]));
  const saved=s.approve(r);
  assert.notEqual(saved.id,editing.id);
  assert.equal(drafts.latest().id,editing.id);
  assert.throws(()=>s.approve(r));
  assert.equal(drafts.load(saved.id).project.title,'Idra di Cenere · Palla di fuoco');
  function restore(campaign,overrides={}) {
    const {sheet,rows:[copy]}=analyze({...example(),...overrides});
    approvals(storage,campaign,sheet).restore(copy);
    return copy;
  }
  assert.equal(restore('prima').saved,saved.id);
  assert.ok(!restore('seconda').saved);
  assert.ok(!restore('prima',{worldId:'altro'}).saved);
  assert.match(restore('prima',{name:'Idra cambiata'}).warning,/cambiata/);
});

test('una fase isolata resta distinguibile dopo l’approvazione e la riapertura',()=>{
  const actor={...example(),items:[{name:'Immagine speculare',type:'spell',system:{level:2,source:{rules:'2024'}}}]};
  const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
  const {sheet,rows:[row]}=analyze(actor);
  assert.equal(row.status,'compare');
  reuse(row,row.candidates[0]);
  const s=approvals(storage,'prima',sheet);
  s.approve(row);
  const [copy]=analyze(actor).rows;
  s.restore(copy);
  assert.equal(copy.status,'saved');
  assert.equal(copy.candidate.partial,true);
  assert.match(copy.project.title,/Una fase/);
});
