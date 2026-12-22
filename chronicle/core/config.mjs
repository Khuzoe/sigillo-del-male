import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {writeFileSync,renameSync,readFileSync,existsSync,mkdirSync,unlinkSync} from 'node:fs';
import {readJson} from './memory.mjs';

export const validId=id=>typeof id==='string'&&/^[a-z0-9][a-z0-9-]{0,62}$/.test(id)&&! /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(id);
export function saveJson(path,v){
  writeFileSync(path+'.new',JSON.stringify(v,null,2),{mode:0o600});
  renameSync(path+'.new',path);
}
export function localDate(d=new Date()){
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
export function localConfig(root,campaigns){
  const filename=join(root,'config.json');
  const file=readJson(filename,{});
  return {campaigns:[...campaigns,...(file.campaigns||[])].filter((c,i,a)=>validId(c.id)&&a.findIndex(v=>v.id===c.id)===i),
    selected:file.selected||campaigns.at(-1)?.id,profiles:file.profiles||{},playerLinks:file.playerLinks||{},
    media:file.media||{},backupDir:file.backupDir||'',autoLaunch:!!file.autoLaunch};
}
export function profile(config,id){
  return {guildId:'',voiceId:'',textId:'',operators:[],members:[],notify:false,autoConnect:false,autoAnalyze:false,autoPublish:false,origin:'',...config.profiles[id]};
}
// Secrets never enter the database, backups, logs, CLI arguments, or browser storage.
export class Vault {
  constructor(root){
    this.dir=join(root,'Credenziali');mkdirSync(this.dir,{recursive:true});
    this.transient=new Map();
  }
  path(key){
    if(!/^[a-z0-9-]+$/.test(key))throw Error('Nome credenziale non valido.');
    return join(this.dir,key+'.bin');
  }
  has(key){return this.transient.has(key)||existsSync(this.path(key))}
  protect(value,write){
    const ps='Add-Type -AssemblyName System.Security; $data=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::'+(write?'Protect':'Unprotect')+'($data,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))';
    const out=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{input:Buffer.from(value).toString('base64'),windowsHide:true,encoding:'utf8',timeout:15000});
    if(out.status!==0||!out.stdout.trim())throw Error('Windows non ha potuto proteggere o aprire la credenziale.');
    return Buffer.from(out.stdout.trim(),'base64');
  }
  set(key,secret){
    const path=this.path(key);
    if(!secret){this.transient.delete(key);if(existsSync(path))unlinkSync(path);return}
    if(process.platform==='win32'){
      const bytes=this.protect(secret,true);
      writeFileSync(path+'.new',bytes);renameSync(path+'.new',path);
    }
    this.transient.set(key,secret);
  }
  get(key){
    if(!this.has(key))return '';
    if(!this.transient.has(key))this.transient.set(key,this.protect(readFileSync(this.path(key)),false).toString());
    return this.transient.get(key);
  }
}
