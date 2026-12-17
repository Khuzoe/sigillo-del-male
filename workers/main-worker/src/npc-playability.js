// Called once while building an AI proposal, never on a manual edit or a saved draft.
import {elements} from "../../../assets/js/shared/khuzoe-rules.mjs";
const text={type:"string"};
const obj=properties=>({type:"object",properties,required:Object.keys(properties),additionalProperties:false});
const choice=(...values)=>({type:"string",enum:values});
const impact=obj({
  activity:text, outcome:choice("damage","control","elsewhere","manual"),
  formula:text, kind:choice("",...Object.keys(elements)), inferred:{type:"boolean"}, reason:text
});
const impacts={type:"array",items:impact};
function extend(schema,more){
  return {...schema,properties:{...schema.properties,...more},required:[...schema.required,...Object.keys(more)]};
}
export function gameplaySchema(schema,{sheet=false,appendOnly=false,blocks}={}){
  const extra={impacts};
  if(blocks)extra.blocks=obj({mode:appendOnly?choice("keep","append"):choice("keep","append","replace","remove"),rules:blocks});
  if(!sheet)return extend(schema,extra);
  const ops=schema.properties.operations;
  return {...schema,properties:{...schema.properties,operations:{...ops,items:extend(ops.items,extra)}}};
}
export const gameplayInstructions = [
 "Obiettivo: produrre una scheda D&D5e giocabile con i dati disponibili. Conserva valori e intenzioni espliciti del DM, incluso zero. Non chiedere dettagli che puoi dedurre. Ricava ciò che manca da GS, caratteristiche, attacchi simili e ruolo della creatura. Elenca in assumptions valori e motivazioni delle stime. Mantieni i testi coerenti con ogni tiro.",
 "Verifica ogni attività nuova o modificata: attivazione, portata, bersagli, tiro per colpire e danni oppure TS, CD e conseguenze per successo e fallimento. Controlla usi, recupero, durata, fine ed eventuali effetti. Configura davvero le attività native, non limitarti a descriverle. Non cambiare elementi estranei alla richiesta. Nel testo mantieni le regole complete anche quando una parte si gestisce al tavolo.",
 "Per ogni nuovo attacco offensivo, danno o TS con danno inserisci i dadi e il tipo nei campi nativi anche se il DM ha omesso il valore. Esempio: un morso lacerante ferisce, un tocco che applica solo una condizione può non ferire. Nessun danno implicito su cure, controllo puro, buff, presa o azioni narrative. Non duplicare il danno base, un tiro successivo o un blocco. Se il DM specifica nessun danno rispettalo.",
 "Controllo finale impacts: una riga per ciascun attacco, TS o danno che stai creando o modificando, con activity uguale alla sua chiave, ID o alias. Per le altre operazioni restituisci []. outcome damage per danni diretti con formula semplice e kind, control per nessun danno, elsewhere se già su arma, seguito o blocco, manual solo per una clausola impossibile. inferred indica una tua stima, reason la motivazione in italiano. Usa stringhe vuote nei campi non pertinenti.",
 "Un attacco con TS su colpo richiede due attività collegate, il seguito senza ulteriore costo. Un TS ripetuto a fine turno non è il TS iniziale. Evita doppie applicazioni di condizioni. Mai inventare macro, script, flag, un effetto fittizio o un tiro per la sola narrativa. Se una clausola non è rappresentabile automatizza tutte le altre, scrivila per esteso nella descrizione della relativa capacità e riportala in unsupported con nome e istruzione per il DM. Non limitare il libero arbitrio del DM."
].join("\n");
export const blockInstructions = "Per una modifica usa blocks, e soltanto per Item di gioco. In blocks.rules inserisci le regole del catalogo. Con un TS ripetuto a fine turno usa saveEnd se il catalogo lo consente. Per azioni meccaniche già coperte dai blocchi evita di replicare la condizione in npcRules. Per un aggiornamento lascia invariato il resto della scheda e proteggi le risorse consumate. Per gli altri elementi usa mode keep e rules []. keep preserva tutte le regole esistenti, append aggiunge le nuove, replace sostituisce il piano completo solo quando è richiesto, remove con rules [] elimina solo su esplicita richiesta. Usa l’ID attività esistente o l’alias della nuova attività nello stesso Item. Mai scrivere flags.khuzoe-automations.composition in changes. Il multiattacco resta manuale. Un Item interamente passivo può avere blocchi senza attività.";
const zeroPattern=/\b(?:nessun[oa]? dann[oi]|(?:senza|zero|0)\s+(?:infliggere |causare |fare )?dann[oi]|non (?:infligge|fa|causa|deve (?:fare|infliggere|causare)) (?:alcun )?dann[oi]|(?:does not deal|deals? no|no) damage)\b/i;
const noDamage={test(value){
  const text=readable(value);
  // A conditional success, an extra rider, or a zero-damage stage is not
  // a request to erase all damage from a multi-part action.
  return text.split(/[.!?;\n]/).some(s=>zeroPattern.test(s)&&
    !/\b(?:se|salvo|quando|qualora|riuscit\w*|success\w*|super\w*|mancat\w*|falliment\w*|aggiuntiv\w*|extra|dirett\w*|invece|tranne|unless|if|when|save|miss|additional)\b/i.test(s));
}};
const harm=/\b(?:mor[sd]\w*|zann\w*|artigli\w*|pugn[oi]|graffi\w*|schiant\w*|lacer\w*|sbran\w*|trasfigg\w*|perfor\w*|sferza\w*|ustion\w*|danneggi\w*|ferisc\w*|bite|claw\w*|slam|slash\w*|sting|rend|gore|(?:infligge|causa|subisce|provoca) (?:\w+ )?dann[oi])\b/i;
const control=/\b(?:afferra\w*|trattien\w*|trattenut\w*|trasform\w*|pietrific\w*|paralizz\w*|sping\w*|presa|incantat\w*|teletrasport\w*|disarm\w*|restrained|grapple\w*|petrifi\w*)\b/i;
const category=[["fire",/fuoco|fiamma|ustion|fire/i],["cold",/freddo|gelid|ghiacci|cold/i],["necrotic",/necrotic/i],["lightning",/fulmine|elettric|lightning/i],["poison",/veleno|poison/i],["acid",/acid/i],["psychic",/psichic|psychic/i],["radiant",/radiant/i],["thunder",/tuon|thunder/i],["force",/\bforza magica|force\b/i],["piercing",/perfor|mors|zann|bite|piercing|sting/i],["slashing",/taglient|artigli|claw|slash|graffi|lacer/i],["bludgeoning",/contundent|pugn|slam|schiant/i]];
const compact=s=>String(s??"").replace(/\s/g,"").toLowerCase();
const valid=s=>/^(?:(?:[1-9]|[1-3]\d|40)d(?:4|6|8|10|12|20)(?:[+-]\d{1,2})?|[1-9]\d{0,2})$/.test(compact(s));
const readable=s=>String(s||"").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim();
const hasPart=p=>p?.custom?.enabled?!!compact(p.custom.formula)&&compact(p.custom.formula)!=="0":!!(Number(p?.number)>0&&p?.denomination||compact(p?.bonus)&&compact(p.bonus)!=="0"||p?.formula&&compact(p.formula)!=="0");
function combatStats(actor,activity){
  const sys=actor?.system??{};
  const ranged=(activity.attack?.kind??activity.attack?.type?.value)==="ranged";
  const spell=(activity.attack?.classification??activity.attack?.type?.classification)==="spell"||activity.type==="save";
  const score=key=>Number(sys.abilities?.[key]?.value??actor?.derived?.abilities?.[key]?.value)||10;
  const stat=spell?(sys.attributes?.spellcasting?score(sys.attributes.spellcasting):Math.max(score("int"),score("wis"),score("cha"))):score(ranged?"dex":"str");
  const cr=Number(sys.details?.cr)||0;
  const mod=Math.min(10,Math.max(-5,Math.floor((stat-10)/2)));
  const prof=Number(sys.attributes?.prof??actor?.derived?.attributes?.prof)||Math.max(2,Math.ceil(cr/4)+1);
  return {cr,bonus:spell?0:Math.max(0,mod),attack:Math.round(prof+mod)};
}
function estimate(actor,activity,request){
  const {cr,bonus}=combatStats(actor,activity);
  const type=category.find(([,re])=>re.test(request))?.[0]??"bludgeoning";
  const pattern=/\b(\d{1,2}d(?:4|6|8|10|12|20)(?:\s*[+-]\s*\d{1,2})?)\b/i;
  const stated=/\b(?:cur[ae]|guari\w*|heal\w*|pf|hp|round|bonus)\b/i.test(request)?null:request.match(pattern)?.[1];
  const formula=valid(stated)?compact(stated):(cr>=17?3:cr>=5?2:1)+"d"+(cr>=1?8:6)+(bonus?"+"+bonus:"");
  return {formula,type};
}
function extraNote(arrays,key,note){
  const list=arrays[key];if(!Array.isArray(list)||list.includes(note))return;
  if(list.length<12)list.push(note);else if(list.at(-1).length+note.length<1995)list[list.length-1]+=" · "+note;
}
function direct(activity,ctx){
  const {request,local,line,actor,notes,links,name}=ctx;
  const hasDamage=ctx.hadDamage;
  const manual=line?.outcome==="manual";
  const text=(request+" "+local).trim();
  const wantsDamage=line?.outcome==="damage"&&valid(line.formula);
  if(manual)extraNote(notes,"unsupported",name+" · "+(readable(line.reason)||"Risolvi questa parte al tavolo.").slice(0,360));
  if(noDamage.test(request)||(!request&&noDamage.test(local)))return hasDamage||ctx.inherited?{clear:true}:null;
  if(hasDamage){
    if(line?.inferred)extraNote(notes,"assumptions",name+" · "+(readable(line.reason)||"Danni stimati sulla scheda della creatura.").slice(0,390));
    return null;
  }
  if(manual||links&&!(ctx.separateDamage&&wantsDamage)||ctx.explicitZero||["elsewhere","control"].includes(line?.outcome)||noDamage.test(local))return null;
  const offensive=line?.outcome==="damage"||activity.type==="damage"||
    (activity.type==="save"&&ctx.singleActivity&&/\bdann[oi]\b/i.test(text)&&harm.test(text))||
    (activity.type==="attack"&&harm.test(text)&&(!control.test(text)||/\bdann[oi]\b/i.test(text)));
  if(!offensive)return null;
  const fallback=estimate(actor,activity,text);
  const formula=valid(line?.formula)?compact(line.formula):fallback.formula;
  const type=Object.hasOwn(elements,line?.kind)?line.kind:fallback.type;
  const reason=readable(line?.reason).slice(0,230)||"Valore proposto per un attacco offensivo incompleto. Verifica il bilanciamento.";
  extraNote(notes,"assumptions",name+" · Aggiunti "+formula+" ("+elements[type].toLowerCase()+"). "+reason);
  return {formula,type};
}
function lineFor(list,id,alias){
  return Array.isArray(list)?list.find(e=>e?.activity===id||alias&&e?.activity===alias):undefined;
}
const damageBlock=(list,key)=>list?.some(b=>["damage","tick","leech","hazard","progress","progressCurse","curse"].includes(b.action)&&(!b.activity||b.activity===key));
export function finishNewAbility(value,actor,request=""){
  const {impacts,...result}=structuredClone(value);
  const list=result.activities;
  if(!Array.isArray(list))return result;
  if(!list.length&&!readable(result.flavor)&&result.unsupported?.length)
    result.flavor=result.unsupported.map(readable).join(" ").slice(0,2000);
  const main=list.filter(a=>a.type==="attack");
  const scoped=main.length<=1 && (list.length===1||list.every(a=>a===main[0]||main[0]?.next===a.key));
  const saveCount=list.filter(a=>a.type==="save").length;
  for(const a of list){
    if(!["attack","damage","save"].includes(a.type))continue;
    const line=lineFor(impacts,a.key);
    const explicitZero=a.damage?.some(d=>compact(d.formula)==="0");
    if(Array.isArray(a.damage))a.damage=a.damage.filter(d=>compact(d.formula)&&compact(d.formula)!=="0");
    if(a.type==="save" && a.save && !Number(a.save.dc)){
      const stated=saveCount===1?request.match(/\b(?:CD|DC)\s*(\d{1,2})\b/i)?.[1]:null;
      a.save.dc=Number(stated)||Math.max(1,8+combatStats(actor,a).attack);
      extraNote(result,"assumptions",a.name+" · CD "+a.save.dc+(stated?" ripresa dalla richiesta.":" stimata da competenza e caratteristica magica."));
    }
    if(a.type==="attack" && a.attack && (a.attack.bonus==null||a.attack.bonus==="")){
      const stated=scoped?request.match(/([+-]\d{1,2})\s*(?:al tiro )?per colpire/i)?.[1]:null;
      a.attack.bonus=stated==null?combatStats(actor,a).attack:Number(stated);
      extraNote(result,"assumptions",a.name+" · Bonus per colpire "+a.attack.bonus+(stated?" ripreso dalla richiesta.":" stimato da competenza e caratteristica."));
    }
    const next=a.next&&list.find(b=>b.key===a.next);
    const separateDamage=next?.damage?.length>0 && !damageBlock(result.automations,a.key) &&
      !next.damage.some(d=>d.type===line?.kind&&compact(d.formula)===compact(line?.formula));
    const out=direct(a,{actor,line,name:a.name||result.name,notes:result,separateDamage,singleActivity:list.length===1,
      request:scoped?request:"",explicitZero,local:[result.name,a.name,list.length===1?readable(result.flavor):""].join(" "),
      hadDamage:a.damage?.some(d=>compact(d.formula)&&compact(d.formula)!=="0"),
      links:damageBlock(result.automations,a.key)||!!a.next&&list.some(b=>b.key===a.next&&(b.damage?.some(d=>valid(d.formula))||lineFor(impacts,b.key)?.outcome==="damage"||damageBlock(result.automations,b.key)))});
    if(!out)continue;
    if(out.clear){a.damage=[];extraNote(result,"assumptions",result.name+" · Rispettata la richiesta di non infliggere danni.");}
    else a.damage=[out];
  }
  return result;
}

function damagePart({formula,type}){
  const m=formula.match(/^(\d+)d(\d+)([+-]\d+)?$/);
  return {number:m?+m[1]:1,denomination:m?+m[2]:6,bonus:m?.[3]?String(+m[3]):"",types:[type],custom:{enabled:!m,formula:m?"":formula},scaling:{mode:"",number:null,formula:""}};
}
// Scope estimates to newly created or explicitly addressed activities. Never
// revise an existing attack while translating, changing a name or editing HP.
export function finishEditedItem(item,original,op,{actor,notes,request=""}){
  const acts=item.system?.activities??{},base=original.system?.activities??{};
  const blocks=item.flags?.["khuzoe-automations"]?.composition?.rules;
  const rows=Object.entries(acts).filter(([,a])=>["attack","save","damage"].includes(a?.type));
  // A whole-sheet request has no per-Item prompt. Honour an explicit
  // no-damage clause even when the provider adds damage to an old attack.
  const harmless=notes?.mode==="automate"&&noDamage.test(original.system?.description?.value);
  for(const [key,a] of rows){
    const line=lineFor(op.impacts,key,a._id);
    const old=base[key];
    if(harmless){
      const parts=a.damage?.parts??[], prior=old?.damage?.parts??[];
      if(parts.length>prior.length&&parts.slice(prior.length).some(hasPart)){
        if(a.type==="damage"&&!old)throw new Error("Il testo esclude i danni diretti.");
        a.damage.parts=structuredClone(prior);
        extraNote(notes,"assumptions",item.name+" · Il testo esclude i danni diretti. Mantenuti solo i valori già presenti.");
      }
      continue;
    }
    const repairing=rows.length===1&&/\b(?:complet\w*|corregg\w*|dann[oi]|dadi|giocabil\w*|sistem\w*|ripar\w*)\b/i.test(request);
    const changingMechanics=op.changes?.some(c=>!c.path||!(c.path==="name"||c.path.includes("description.")||c.path.endsWith(".name")));
    if(old&&!repairing&&(!line||op.changes?.length&&!changingMechanics))continue;
    const named=a.name||item.name;
    const weapon=item.system?.damage?.base;
    const inherited=item.type==="weapon"&&a.type==="attack"&&a.damage?.includeBase!==false&&hasPart(weapon);
    const extra=a.midiProperties?.triggeredActivityId||a.otherActivityId;
    const elsewhere=inherited||damageBlock(blocks,key)||!!acts[extra]?.damage?.parts?.some(hasPart);
    if(old&&old.damage?.parts?.some(hasPart)&&!a.damage?.parts?.some(hasPart)&&!noDamage.test(request))continue;
    const single=rows.length===1||rows.length===2&&rows.some(([,v])=>v.type==="attack"&&acts[v.midiProperties?.triggeredActivityId||v.otherActivityId]);
    const out=direct(a,{actor,line,name:named,notes,singleActivity:rows.length===1,request:single?request:"",
      local:[item.name,a.name,rows.length===1?readable(item.system.description?.value):""].join(" "),
      inherited,hadDamage:a.damage?.parts?.some(hasPart),links:elsewhere});
    if(!out)continue;
    if(out.clear&&old&&!noDamage.test(request))continue;
    a.damage??={};
    if(out.clear){
      a.damage.parts=[];
      if(inherited)a.damage.includeBase=false;
      extraNote(notes,"assumptions",named+" · La richiesta esclude danni diretti.");
    } else {
      a.damage.parts=[damagePart(out)];
      if(a.type==="attack")a.damage.includeBase=false;
    }
  }
}
