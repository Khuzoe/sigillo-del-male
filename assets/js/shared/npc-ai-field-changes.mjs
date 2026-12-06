import {nativeEqual,nativeGet} from './npc-native-model.mjs';

const removed=Symbol('removed');
const record=value=>value!==null && typeof value==='object' && !Array.isArray(value);
const equal=(a,b)=>a===b || a!==removed && b!==removed && nativeEqual(a,b);
const entry=value=>value===removed?{op:'delete'}:{op:'set',value};

export class NpcAiFieldConflict extends Error {
  constructor(path,values){
    super(`Campi sovrapposti con valori diversi per ${path}.`);
    this.path=path;
    this.choices=values.map(entry);
  }
}

function chooseValue(values,path,choose){
  if(values.length===1)return values[0];
  const conflict=new NpcAiFieldConflict(path,values),index=choose?.(conflict);
  if(!Number.isInteger(index)||index<0||index>=values.length)throw conflict;
  return values[index];
}

// Each set of an object also removes keys that existed in its baseline and
// were omitted. Two partial descriptions of a new object can add separate keys.
function mergeRecord(before,objects,children,path,choose){
  const base=record(before)?before:{};
  const keys=new Set([...objects.flatMap(Object.keys),...children.keys()]);
  const out=objects.length?{}:structuredClone(base);
  for(const key of keys){
    const writes=[];
    for(const obj of objects){
      if(Object.hasOwn(obj,key))writes.push({parts:[],value:obj[key]});
      else if(Object.hasOwn(base,key))writes.push({parts:[],value:removed});
    }
    writes.push(...(children.get(key)||[]));
    const value=mergeNode(Object.hasOwn(base,key)?base[key]:undefined,writes,path+'.'+key,choose);
    if(value===removed)delete out[key];
    else Object.defineProperty(out,key,{value,enumerable:true,writable:true,configurable:true});
  }
  return out;
}

function mergeList(before,list,children,path,choose,explicit){
  const out=structuredClone(list);
  for(const [key,writes] of children){
    const index=Number(key);
    if(!Number.isSafeInteger(index)||index<0||index>=list.length||String(index)!==key)throw new Error(`Per cambiare la lunghezza di ${path} indica l’elenco completo.`);
    const values=explicit?[{parts:[],value:list[index]},...writes]:writes;
    const value=mergeNode(before?.[index],values,path+'.'+key,choose);
    if(value===removed)throw new Error(`Per rimuovere un elemento di ${path} indica l’elenco completo.`);
    out[index]=value;
  }
  return out;
}

function mergeNode(before,writes,path,choose){
  const direct=[],children=new Map();
  for(const {parts,value} of writes){
    if(!parts.length){if(!direct.some(other=>equal(other,value)))direct.push(value);continue;}
    const [key,...tail]=parts;
    if(!children.has(key))children.set(key,[]);
    children.get(key).push({parts:tail,value});
  }
  if(direct.length===1&&!children.size)return direct[0];
  if(!direct.length)return Array.isArray(before)?mergeList(before,before,children,path,choose,false):mergeRecord(before,[],children,path,choose);
  if(direct.every(record))return mergeRecord(before,direct,children,path,choose);
  const selected=chooseValue(direct,path,choose);
  if(!children.size)return selected;
  if(record(selected))return mergeRecord(before,[selected],children,path,choose);
  if(Array.isArray(selected))return mergeList(before,selected,children,path,choose,true);
  if(writes.every(write=>!write.parts.length||write.value===removed))return selected;
  const nested=Array.isArray(before)?mergeList(before,before,children,path,choose,false):mergeRecord(before,[],children,path,choose);
  return chooseValue([selected,nested],path,choose);
}

// Coalesce only model proposals. Foundry commands still use the strict native
// patch validator, including its non-overlap, field ownership and base checks.
export function combineNpcAiFields(changes,baseline,choose){
  const paths=new Set(changes.map(change=>change.path)),groups=new Map();
  for(const change of changes){
    const parts=change.path.split('.');
    if(change.path.length>700||parts.some(key=>!key||['__proto__','constructor','prototype'].includes(key)))throw new Error('Percorso del campo non valido.');
    let root=parts[0],length=1;
    while(!paths.has(root))root+='.'+parts[length++];
    if(!groups.has(root))groups.set(root,[]);
    groups.get(root).push({parts:parts.slice(length),value:change.op==='delete'?removed:change.value});
  }
  return Array.from(groups,([path,writes])=>({path,...entry(mergeNode(nativeGet(baseline,path),writes,path,choose))}));
}
