// Read the actual projected Item on every review, including after a manual correction.
// Never infer automation from generated prose.
import {describe, elements, statuses} from "./khuzoe-rules.mjs";
const abilities={str:"For",dex:"Des",con:"Cos",int:"Int",wis:"Sag",cha:"Car"};
const labels={attack:"Attacco",save:"Tiro salvezza",damage:"Danni",heal:"Cura",utility:"Utilità",check:"Prova",cast:"Incantesimo",summon:"Evocazione"};
function formula(part){
    if (!part) return "";
    const dice=part.number && part.denomination ? part.number+"d"+part.denomination : "";
    const bonus=String(part.bonus || "").trim();
    const expr=part.custom?.enabled ? part.custom.formula : dice+(bonus && dice && !/^[+-]/.test(bonus)?"+":"")+bonus;
    return expr ? [expr,...(part.types||[]).map(t=>elements[t]||t)].join(" ") : "";
}
export function activityReview(item){
    const records=item.system?.activities||{}, rolls=[], rules=item.flags?.["khuzoe-automations"]?.composition?.rules||[];
    for(const [key,a] of Object.entries(records)){
        const line=[a.name||labels[a.type]||a.type];
        const cost={action:"Azione",bonus:"Azione bonus",reaction:"Reazione",legendary:"Leggendaria",lair:"Tana"}[a.activation?.type];
        if(cost)line.push(cost);
        if(Number(a.range?.value)>0 && ["m","ft"].includes(a.range.units))line.push(a.range.value+(a.range.units==="m"?" m":" piedi"));
        if(a.attack?.type?.classification==="spell")line.push("Attacco con incantesimo");
        if(a.type==="attack"){
            const bonus=a.attack?.bonus;
            line.push(a.attack?.flat && bonus!=="" && bonus!=null ? (Number(bonus)>=0 && !String(bonus).startsWith("+")?"+":"")+bonus+" per colpire" : "Tiro per colpire");
        }else if(a.type==="save"){
            const stats=[a.save?.ability].flat().filter(Boolean).map(stat=>abilities[stat]||stat);
            const dc=a.save?.dc;
            line.push(["TS",stats.join("/"),dc?.formula&&!dc.calculation?"CD "+dc.formula:"CD dalla scheda"].filter(Boolean).join(" "));
        }
        const parts=(a.damage?.parts||[]).map(formula).filter(Boolean);
        if(a.type==="attack" && a.damage?.includeBase!==false && item.system?.damage?.base){
            const base=formula(item.system.damage.base);
            if(base)parts.unshift(base);
        }
        if(parts.length)line.push(parts.join(" + "));
        else if(a.type==="attack")line.push("Nessun danno diretto");
        if(formula(a.healing))line.push(formula(a.healing)+" PF");
        if(a.damage?.onSave==="half" && parts.length)line.push("Metà con TS riuscito");
        const next=records[a.midiProperties?.triggeredActivityId||a.otherActivityId];
        if(next)line.push("Se colpisce → "+(next.name||labels[next.type]||"attività successiva"));
        const config=item.flags?.["khuzoe-automations"]?.npcRules?.activities?.[key];
        if(config?.conditions?.length)line.push(config.conditions.map(id=>statuses[id]||id).join(", ")+(config.rounds?" per "+config.rounds+" round":" fino alla rimozione"));
        if(config?.healing)line.push("Recupera il "+config.healing*100+"% dei danni");
        rolls.push(line.join(" · "));
    }
    const effects=(item.effects||[]).filter(effect=>!effect.disabled&&effect.name);
    if(effects.length)rolls.push("Effetti configurati · "+effects.map(e=>e.name).join(", "));
    if(item.system?.uses?.max)rolls.push("Utilizzi · "+item.system.uses.max);
    if(!Object.keys(records).length&&!effects.length&&!rules.length)rolls.push("Solo descrizione · Nessun tiro o effetto configurato.");
    return {rolls,blocks:rules.map(r=>(r.activity&&records[r.activity]?.name?records[r.activity].name+' · ':'')+describe(r))};
}
export function renderReview(host,items,manual,notice){
    host.replaceChildren();
    const group=(title,lines,kind)=>{
        if(!lines.length)return;
        const row=document.createElement("div"), heading=document.createElement("strong");
        heading.textContent=title;
        row.className=kind;
        row.append(heading,document.createTextNode(lines.join("\n")));
        host.append(row);
    };
    for(const {item,showName} of items){
        const {rolls,blocks}=activityReview(item);
        const title=showName?item.name+" · ":"";
        group(title+"Foundry",rolls,"is-native");
        group(title+"Automazioni Khuzoe",blocks,"is-khuzoe");
    }
    const warnings=[...new Set(manual.filter(Boolean))];
    notice.textContent=warnings.length?"Da gestire al tavolo\n• "+warnings.join("\n• "):"";
    notice.classList.remove("is-error");
    notice.setAttribute("role","note");
}
