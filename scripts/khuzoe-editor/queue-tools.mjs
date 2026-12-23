// Local tooling for a reviewer. No API dependencies or Foundry writes.
import {readFile} from 'node:fs/promises';
import {catalog,operation,search} from '../../assets/js/shared/khuzoe-blocks/index.mjs';
import {asset} from '../../assets/js/shared/khuzoe-blocks/editor/archive.mjs';
import {findExamples} from '../../assets/js/shared/khuzoe-blocks/editor/astra-examples.mjs';
import {classicContext,classicGuide,describeClassic} from '../../assets/js/shared/khuzoe-blocks/editor/npc-classic.mjs';
import {previewAnswer} from '../../assets/js/shared/khuzoe-blocks/editor/npc-requests.mjs';
import {receiveProposal,tryProject} from '../../assets/js/shared/khuzoe-blocks/editor/npc-session.mjs';
import {readNpc} from '../../assets/js/shared/khuzoe-blocks/editor/npc-sheet.mjs';
import {createLibrary} from '../../assets/js/shared/khuzoe-blocks/simulator/library.mjs';
import {examples} from '../../assets/js/shared/khuzoe-blocks/simulator/examples.mjs';

export const sdk=catalog.moduleVersion;
export const blocks=(term='')=>search(term).map(({id,kind,label})=>({id,kind,label}));
export const details=id=>{
  const result=operation(id);
  if(!result)throw Error('Blocco sconosciuto.');
  return result;
};
export async function examplesFor(instruction){
  const archive=JSON.parse(await readFile(asset('archivio.json'),'utf8'));
  const library=createLibrary({...archive,examples});
  return findExamples({...archive,library,rules:new Map(archive.manifest.rules.map(r=>[r.id,r]))},{instruction});
}
export function localPacket(actor,key){
  const {name,summary,abilities}=readNpc(actor);
  if(!key)return abilities.map(({key,name,kind,existing})=>({key,name,kind,existing}));
  const ability=abilities.find(a=>a.key===key);
  if(!ability)throw Error('Scegli una chiave tra quelle della scheda.');
  return {sdk,name,summary,ability,npc:classicContext(actor,ability),related:abilities.filter(a=>a!==ability).map(a=>a.name)};
}
export function guide(packet){return classicGuide(packet.npc);}

export async function verify(packet,answer){
  const preview=previewAnswer(answer,packet);
  const row={ability:packet.ability};
  receiveProposal(row,preview,'check');
  if(row.composition)return {type:'compositore',validation:'Regole e riferimenti verificati. Prova al tavolo necessaria.',
    steps:describeClassic(row.composition,packet.npc)};
  const result=await tryProject(row.project);
  if(result.state!=='done')throw Error(result.text+' Completa i dati di prova prima della consegna.');
  return {type:'programma',notes:row.trialNotes,simulation:result};
}
