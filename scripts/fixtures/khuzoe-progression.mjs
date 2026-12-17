import {nativeAbilityProposal} from "./npc-native-ability.mjs";
export const request="Attacco con incantesimo a distanza +9, 60 piedi. Colpito, TS Saggezza CD 17. Non infligge danni. Primo fallimento — la creatura è trattenuta (restrained). Secondo fallimento — se già trattenuta da questa capacità diventa pietrificata (petrified) al posto di trattenuta. Remove Curse può interrompere la trasformazione incompleta. Greater Restoration o Wish rimuovono la pietrificazione. A volontà.";
export const step={activity:"gold",event:"failedSave",when:"always",compare:"",target:"target",action:"progressCurse",kind:"restrained",amount:"petrified",cap:0,rounds:0,once:false,ask:false};
const [attack,save]=nativeAbilityProposal.activities;
const base={range:{value:60,units:"ft"},damage:[],rules:{healing:0,conditions:[],rounds:0,expiry:"turnEnd"}};
export const stagedProposal={name:"Moneta di Mida",flavor:"Gambe d’oro, poi statua d’oro.",uses:0,recovery:"lr",balance:"Nessun danno.",assumptions:[],unsupported:[],iconPrompt:"Moneta d’oro",
  activities:[
    {...attack,...base,key:"coin",name:"Moneta",next:"gold",attack:{kind:"ranged",classification:"spell",bonus:9}},
    {...save,...base,key:"gold",name:"Doratura",save:{ability:"wis",dc:17,onSave:"none"}}
  ],automations:[step]};
