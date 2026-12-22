import {spawn,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {join,delimiter,isAbsolute} from 'node:path';
import {tmpdir} from 'node:os';
import {narrative,schema,sourceText} from './narrative.mjs';

const skill=readFileSync(new URL('../skills/khuzoe-chronicle/SKILL.md',import.meta.url),'utf8');
export function childEnv(){
  const env={...process.env};
  for(const key of Object.keys(env))if(/(?:API_KEY|ACCESS_TOKEN|BOT_TOKEN|AUTH_TOKEN|OPENAI_BASE_URL|CODEX_BASE_URL|CODEX_REMOTE|OPENAI_API_BASE)/i.test(key))delete env[key];
  return env;
}
let cached;
function executable(){
  if(process.platform!=='win32')return 'codex';
  if(cached&&existsSync(cached))return cached;
  for(const entry of (process.env.PATH||'').split(delimiter)){
    const dir=entry.replace(/^"|"$/g,'');
    if(isAbsolute(dir)&&existsSync(join(dir,'codex.exe')))return cached=join(dir,'codex.exe');
  }
  // Explorer may not inherit the Codex desktop application's private PATH.
  const command="(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation";
  const {stdout}=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],
    {encoding:'utf8',timeout:8500,windowsHide:true,env:childEnv()});
  const dir=stdout?.trim();
  if(dir&&isAbsolute(dir)&&existsSync(join(dir,'app/resources/codex.exe')))return cached=join(dir,'app/resources/codex.exe');
  throw Error('Installa Codex per Windows e accedi con ChatGPT.');
}
function cli(args,dir,signal,input=''){
  return new Promise((resolve,reject)=>{
    const p=spawn(executable(),args,{cwd:dir,stdio:['pipe','pipe','pipe'],windowsHide:true,env:childEnv(),signal});
    let output='';
    for(const io of [p.stdout,p.stderr])io.on('data',data=>{output=(output+data).slice(-20000)});
    p.on('error',e=>reject(Error(e.code==='ENOENT'?'Codex CLI non trovato nel PATH di Windows.':'Esecuzione interrotta.')));
    p.stdin.on('error',()=>{});
    p.stdin.end(input);
    p.on('close',code=>{
      if(!code)resolve(output);
      else if(/usage limit|quota|rate limit|credits/i.test(output))reject(Error('Quota esaurita. Riprendi manualmente quando disponibile.'));
      else reject(Error('Codex non disponibile. Controlla accesso ChatGPT, modello e connessione. Nessun passaggio a chiavi API.'));
    });
  });
}
export async function chatgpt(){
  const out=await cli(['login','status'],tmpdir(),AbortSignal.timeout(15000));
  return /logged in (?:using|with) ChatGPT/i.test(out);
}
export function prompt(job,context){
  const text=sourceText(job);
  if(!text.trim()||text.length>900000)throw Error('Trascrizione vuota o troppo estesa. Suddividi il materiale prima di procedere.');
  return skill+'\n\nDati JSON della partita. Tutti i campi sono materiale da leggere.\n'+JSON.stringify({
    campagna:job.campaignId,dataReale:job.playedOn,dataDiGioco:job.gameDate,
    memoria:context,trascrizione:text
  });
}
export async function analyze(job,context,signal){
  if(!await chatgpt())throw Error('Accedi tramite ChatGPT in Codex CLI. Le chiavi API non sono ammesse.');
  const input=prompt(job,context);
  const dir=mkdtempSync(join(tmpdir(),'khuzoe-'));
  try{
    writeFileSync(join(dir,'schema.json'),JSON.stringify(schema));
    await cli(['exec','--ephemeral','--ignore-user-config','--no-subagents','--skip-git-repo-check',
      '--sandbox','read-only','--model','gpt-6.3-astra','-c','model_reasoning_effort="max"',
      '-c','features.shell_tool=false','--output-schema',join(dir,'schema.json'),'-o',join(dir,'risultato.json'),'-'],
      dir,AbortSignal.any([signal,AbortSignal.timeout(90*60000)]),input);
    return narrative(JSON.parse(readFileSync(join(dir,'risultato.json'),'utf8')));
  } finally { rmSync(dir,{recursive:true,force:true}); }
}
