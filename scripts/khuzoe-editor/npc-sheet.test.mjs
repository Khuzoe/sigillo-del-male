import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readNpc, npcInstruction } from '../../assets/js/shared/khuzoe-blocks/editor/npc-sheet.mjs';

const flags = {'khuzoe-automations':{composition:{rules:[{name:'RISERVATO'}]}}};
function managed(items) {
  return {actorType:'npc',actorId:'ear',worldId:'demo',name:'Sentinella',definition:{
    attributes:{ac:{value:16},hp:{max:90},senses:{ranges:{blindsight:30},units:'ft'}},
    abilities:{str:{value:18,mod:4}},traits:{dr:{value:['fire']}},items
  }};
}

test('Scheda gestita della wiki, valori di tiro effettivi e dati minimi per Astra',()=>{
  const npc = managed([{itemId:'id',type:'spell',name:'Fireball',definition:{
    identifier:'fireball',flags,source:{rules:'2024'},level:3,
    description:'<p>Fiamma &amp; calore</p><section class="secret"><b>RISERVATO</b></section><script>RISERVATO</script> <a href="https://RISERVATO">Regola</a> @UUID[Item.RISERVATO]{Danno}',
    activities:{key:{type:'save',save:{ability:['dex'],dc:{formula:'14'}},target:{template:{type:'sphere',size:20,units:'ft'}},
      damage:{parts:[{number:7,denomination:6,types:['fire']}]}}},
    effectiveRolls:{formulaVersion:2,activities:[{id:'key',damage:[{formula:'8d6',types:['fire']}],save:{dc:16,abilities:['dex']}}]}
  }},{name:'RISERVATO',type:'feat',private:true}]);
  const original = structuredClone(npc);
  const sheet = readNpc(npc);
  assert.deepEqual(npc,original);
  assert.deepEqual(sheet.warnings,[]);
  assert.equal(sheet.id,'ear');
  assert.equal(sheet.worldId,'demo');
  assert.match(sheet.summary,/CA 16.*PF 90.*FOR 18.*Vista cieca 30 ft.*Resistenze fire/);
  assert.equal(sheet.abilities.length,1);
  const [fire] = sheet.abilities;
  assert.equal(fire.actorName,sheet.name);
  assert.equal(fire.identifier,'fireball');
  assert.equal(fire.type,'spell');
  assert.equal(fire.kind,'Incantesimo');
  assert.equal(fire.edition,2024);
  assert.equal(fire.existing,true);
  assert.equal(fire.level,3);
  assert.equal(fire.dc,16);
  assert.deepEqual(fire.area,{shape:'circle',size:20});
  assert.match(fire.description,/Fiamma & calore.*Regola Danno.*TS DES CD 16.*8d6 fire/);
  assert.doesNotMatch(JSON.stringify(sheet)+npcInstruction(sheet,fire),/RISERVATO|https:|<p>|@UUID|7d6|CD 14/);
});

test('JSON Foundry, reazione con arma e componenti aggiuntive, niente note GM o effetti nascosti',()=>{
  const sheet = readNpc({_id:'boss',type:'npc',name:'Custode',system:{details:{biography:{value:'RISERVATO'}}},
    items:[{_id:'iron',type:'weapon',name:'Colpo',flags,system:{
      source:{rules:'2014'},range:{reach:10,units:'ft'},description:{value:'Blocca. https://RISERVATO',chat:'RISERVATO'},
      damage:{base:{number:1,denomination:8,bonus:'@mod',types:['slashing']}},
      activities:{strike:{type:'attack',activation:{type:'reaction'},damage:{parts:[{number:2,denomination:4,types:['cold']}]}}}
    },effects:[{name:'RISERVATO',hidden:true},{name:'Veleno',duration:{rounds:2}}]},
    {type:'loot',name:'Moneta'}]});
  assert.equal(sheet.abilities.length,1);
  const [hit] = sheet.abilities;
  assert.equal(hit.existing,true);
  assert.equal(hit.edition,2014);
  assert.equal(hit.range,10);
  assert.equal(hit.kind,'Reazione');
  assert.match(hit.description,/1d8\+@mod slashing.*2d4 cold.*Veleno.*round 2/);
  assert.doesNotMatch(npcInstruction(sheet,hit),/RISERVATO|https:|Moneta/);
});

test('Le copie interne di Cast restano escluse, due vere capacità omonime restano distinte',()=>{
  const npc = managed([{name:'Cast',itemId:'weapon',type:'feat',definition:{
    activities:{a:{type:'cast',spell:{spellbook:false}}}
  }},{name:'Copia',type:'spell',cachedFor:'Actor.A.Item.weapon.Activity.a'},
  {name:'Aura',itemId:'a1',type:'feat'},{name:'Aura',itemId:'a2',type:'feat'}]);
  const first = readNpc(npc).abilities;
  assert.deepEqual(first.map(a=>a.name),['Cast','Aura','Aura']);
  assert.equal(new Set(first.map(a=>a.key)).size,3);
  npc.definition.items.reverse();
  assert.deepEqual(readNpc(npc).abilities.map(a=>a.key),first.map(a=>a.key).reverse());
});

test('Bestiario legacy, tratti duplicati, condizioni, area, passiva e ricarica',()=>{
  const sheet = readNpc({name:'Drago',foundry:{abilitiesList:[{
    name:'Soffio',kind:'save',section:'reaction',targetTemplateType:'cone',targetTemplateSize:'15',
    damageParts:[{formula:'4d6',type:'cold'}],saveAbility:'dex',saveDc:15,recharge:5,
    rider:{alwaysConditions:['prone'],failConditions:['stunned'],failDamageParts:[{formula:'1d4',type:'fire'}],
      successMode:'half',advancedEffects:[{name:'Lento',duration:{rounds:2}}]}
  },{name:'Rigenerazione',kind:'passive',passive:{id:'regeneration',valueLabel:'PF'},passiveValue:10,passiveBreakDamageTypes:['fire']}]},
  details:{traits:[{name:'SOFFIO'},'Rigenerazione','Furtività']}});
  assert.equal(sheet.abilities.length,3);
  const [breath,heal,extra] = sheet.abilities;
  assert.equal(breath.kind,'Reazione');
  assert.deepEqual(breath.area,{shape:'cone',size:15});
  assert.equal(breath.dc,15);
  assert.match(breath.description,/TS DES CD 15.*4d6 cold.*prone.*dimezzati.*stunned.*1d4 fire.*Lento.*round 2.*Ricarica d6 5/);
  assert.equal(heal.identifier,'regeneration');
  assert.match(heal.description,/PF 10.*fire/);
  assert.equal(extra.kind,'Tratto');
  assert.equal(extra.hasDetails,false);
  assert.match(sheet.warnings.join(' '),/prive di dettagli/);
});

test('Astra riceve il dettaglio collegato e la precisazione, evitando di troncare le regole',()=>{
  const sheet = readNpc(managed([
    {name:'Multiattacco',description:'Due volte Morso'},
    {name:'Morso',description:'Se colpisce 2d8.'},
    {name:'Nascondersi',description:'Testo non pertinente'},
    ...Array.from({length:300},(_,i)=>({name:'Altra capacità '+i}))
  ]));
  const [ability] = sheet.abilities;
  const prompt = npcInstruction(sheet,ability,'Solo una volta per turno.');
  assert.match(prompt,/Due volte Morso.*Solo una volta per turno.*Se colpisce 2d8/s);
  assert.doesNotMatch(prompt,/Testo non pertinente/);
  assert.ok(prompt.length<=4000);
  assert.throws(()=>npcInstruction(sheet,{...ability,description:'x'.repeat(4001)}),/superano/);
  assert.throws(()=>npcInstruction(sheet,ability,'x'.repeat(4001)),/superano/);
});

test('Tiri derivati nascosti e link a capacità pubbliche',()=>{
  const sheet = readNpc(managed([{name:'Colpo',type:'feat',descriptionLinks:{'Item.RISERVATO':'Artigli'},
    definition:{
      description:'Attacca con @UUID[Item.RISERVATO]. <section class="secret" title="a > b"><section>RISERVATO</section>RISERVATO</section>',
      activities:{strike:{name:'Artigli',type:'attack'},secret:{hidden:true,name:'RISERVATO'}},
      effectiveRolls:{formulaVersion:2,activities:[
        {id:'strike',damage:[{formula:'2d6',types:['slashing']}]},
        {id:'secret',name:'RISERVATO',damage:[{formula:'3d8'}]},
        {id:'private',private:true,name:'RISERVATO'}
      ]}
    }}]));
  const prompt=npcInstruction(sheet,sheet.abilities[0]);
  assert.match(prompt,/Attacca con Artigli.*2d6 slashing/);
  assert.doesNotMatch(prompt,/RISERVATO|3d8/);
});

test('Scheda vuota o non valida',()=>{
  assert.throws(()=>readNpc(null),/scheda PNG/);
  const sheet=readNpc({});
  assert.equal(sheet.abilities.length,0);
  assert.equal(sheet.summary,'');
  assert.equal(sheet.warnings.length,2);
});
