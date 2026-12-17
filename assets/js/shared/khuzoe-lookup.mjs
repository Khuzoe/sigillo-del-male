// Local catalogue search for offline checks. The index contains only public rule names and editions.
import {libraryInfo,names} from "./khuzoe-reference.mjs";
const normalize=s=>String(s??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const aliases=new Map(Object.entries({
 "aiuto":"aid","benedizione":"bless","dardo incantato":"magic missile","palla di fuoco":"fireball","scudo":"shield",
 "cura ferite":"cure wounds","parola guaritrice":"healing word","mano magica":"mage hand","passo velato":"misty step",
 "invisibilita":"invisibility","arma spirituale":"spiritual weapon","velocita":"haste","multiattacco":"multiattack",
 "resistenza leggendaria":"legendary resistance","resistenza magica":"magic resistance","rigenerazione":"regeneration",
 "attacco furtivo":"sneak attack","forma selvatica":"wild shape","ira":"rage","fiamma sacra":"sacred flame",
 "raggio di gelo":"ray of frost","blocca persone":"hold person","oscurita":"darkness","controincantesimo":"counterspell"
}));
let index,maxWords;
function prepare(){
 if(index)return;
 index=new Map();maxWords=0;
 for(const line of names.split("\n")){
   const [id,name,year,registered]=line.split("\t");
   const key=normalize(name);
   maxWords=Math.max(maxWords,key.split(" ").length);
   if(!index.has(key))index.set(key,[]);
   index.get(key).push({name,category:libraryInfo.categories[Number(id)],edition:Number(year),...(registered?{registered}: {})});
 }
}
export function lookupCatalog(title){
 prepare();
 const words=normalize(title).split(" ").slice(0,1600);
 const hits=new Map();
 for(let i=0;i<words.length&&hits.size<60;i++){
   let key="";
   for(let j=i;j<Math.min(i+maxWords,words.length);j++){
     key+=(key?" ":"")+words[j];
     if(key.length<3)continue;
     const rows=index.get(aliases.get(key)??key);
     if(!rows)continue;
     for(const row of rows){
       const k=row.category+"|"+row.name;
       if(!hits.has(k))hits.set(k,{row,score:Math.min(7,j-i)*4+(row.registered?2:0)+(row.edition===2014?1:0)});
     }
   }
 }
 return [...hits.values()].sort((a,b)=>b.score-a.score).slice(0,10).map(hit=>hit.row);
}
