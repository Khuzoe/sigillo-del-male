import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogEntries} from '../core/memory.mjs';
import {linkRecord,narrative,sourceText} from '../core/narrative.mjs';
import {childEnv,prompt} from '../core/astra.mjs';
import {sync} from '../core/wiki.mjs';

const draft={
  title:'Tre giorni al ponte',teaser:'Il sigillo riappare.',party:['Sara'],questions:['Verifica nome'],
  scenes:[{id:'p',title:'Il ponte',type:'discovery',text:'Sono passati tre giorni.',present:[],mentioned:['La custode']}],
  threads:[{id:'t',by:'Vera',about:['La custode'],kind:'report',ref:'p',text:'Il sigillo è in città.',topic:'',status:''}],
  deadlines:[{title:'La consegna',ref:'p',time:'06:30',dayOffset:3,when:'Fra tre giorni',text:'55 coperte'}],
  resume:{where:'Il ponte',situation:'Il gruppo attraversa il ponte.'}
};
test('il diario conserva indizi e sorgenti e scarta i campi meccanici del formato precedente',()=>{
  const legacy={...structuredClone(draft),format:'wiki-session/1',xp:240};
  legacy.resume.checks=[{roll:10}];
  const clean=narrative(legacy);
  assert.equal(clean.deadlines[0].text,'55 coperte');
  assert.equal(clean.resume.checks,undefined);
  assert.equal(clean.xp,undefined);
  assert.throws(()=>narrative({...draft,initiative:15}),/Struttura/);
  assert.throws(()=>narrative({...draft,threads:[{...draft.threads[0],ref:'bad'}]}),/Scena/);
  assert.throws(()=>narrative({...draft,threads:[{...draft.threads[0],status:'resolved'}]}),/chiusura/);
  const links=[{type:'npc',id:'f',name:'Vera'}];
  const {record,issues}=linkRecord({draft},links,{'la custode':'Vera'});
  assert.equal(record.links.length,1);
  assert.deepEqual(record.links[0].aliases,['La custode']);
  assert.ok(!('questions' in record));
  assert.ok(issues.includes(draft.questions[0]));
  assert.ok(linkRecord({draft},[...links,...links]).issues.some(x=>x.startsWith('Omonimia')));
});

test('la memoria indicizza i dossier leggibili, i compagni e le date dei diari precedenti',()=>{
  const entries=catalogEntries('npc',[{name:'Tigre',ownerCharacterId:'sara',relationshipType:'companion',actorId:'b',
    visibility:{state:'dm'},profile:{visibility:{state:'public'},blocks:[{text:'Fedele'},{text:'Non visibile',visibility:{state:'dm'}}]}}]);
  assert.equal(entries[0].type,'npc');
  assert.equal(entries[0].id,'b');
  assert.equal(entries[0].text,'Fedele');
  const manual=catalogEntries('session',[{id:8,date:'30/04/2025 - Inizio',summary:'Al ponte. 21 danni. Il custode fugge.'}])[0];
  assert.equal(manual.date,'30/04/2025');
  assert.equal(manual.text,'Al ponte. Il custode fugge.');
  const grouped=catalogEntries('mission',[{title:'Castello',quests:[{title:'Cortile'},{title:'Segreta',status:'hidden'}]}]);
  assert.equal(grouped[0].text,'Cortile');
});
test('la richiesta per Astra include il testo e i ricordi, esclude percorsi e configurazione',()=>{
  const job={campaignId:'prova',tracks:[{path:'privato.wav'}],segments:[{speaker:'A',text:'Rientriamo.',start:12}],speakers:{A:'Sara'},notes:[{start:1,text:'Indizio'}]};
  assert.equal(sourceText(job),'[1s | Annotazione] Indizio\n[12s | Sara] Rientriamo.');
  const text=prompt(job,{piste:[{nome:'Il ponte'}]});
  assert.ok(text.includes('Il ponte')&&!text.includes('privato.wav'));
  assert.ok(!Object.keys(childEnv()).some(k=>/API_KEY|ACCESS_TOKEN|BOT_TOKEN|AUTH_TOKEN/.test(k)));
  assert.throws(()=>prompt({segments:[]},{}),/vuota/);
});
test('sincronizzazione proiettata con isolamento campagna e recupero parziale',async t=>{
  const data=new Map(),db={id:'prova',set:(k,v)=>data.set(k,v),get:(k,d)=>data.get(k)??d,atomic:fn=>fn()};
  let down=false;
  t.mock.method(global,'fetch',async target=>{
    assert.equal(target.searchParams.get('campaign'),'prova');
    if(down&&target.pathname==='/api/session-journal')throw Error('offline');
    const payload={
      '/api/session-journal':{data:[{id:8,summary:'Ricordo',xp:{total:190}},{id:9,campaignId:'altra',summary:'Altrove'}]},
      '/api/chronicle':{data:[],history:[{id:'ultima',revision:4,active:false}],permissions:{canEdit:true}},
      '/api/calendar':{calendar:{clock:{date:{day:9,monthId:'neve',year:487}},definition:{months:[{id:'neve'}]}}},
      '/api/directory/players':[{id:'sara',name:'Sara',accountId:'personale'}]
    }[target.pathname]||{data:[]};
    return Response.json(payload);
  });
  assert.equal((await sync(db,'simulato')).warnings.length,0);
  assert.equal(db.get('clock'),'487-1-9');
  assert.equal(db.get('heads')[0].revision,4);
  down=true;
  assert.equal((await sync(db,'simulato')).warnings.length,1);
  assert.equal(db.get('online').length,2);
  assert.ok(!/personale|Altrove|190/.test(JSON.stringify([...data.values()])));
});
