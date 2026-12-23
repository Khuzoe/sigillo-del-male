import {address,states} from './npc-requests.mjs';

const element=(tag,cls,text='')=>{
  const node=document.createElement(tag);
  node.className=cls;
  node.textContent=text;
  return node;
};
const campaign=()=>document.documentElement.dataset.campaign;
const token=app=>app.auth?.getToken?.();
export async function mountRequests(root,scope,app){
  const button=root.querySelector('#ka-requests');
  const campaignId=campaign();
  const options={campaignId,cache:false,token:token(app)};
  const active=()=>root.isConnected&&!scope.signal.aborted&&campaign()===campaignId&&token(app)===options.token;
  if(!button||!campaignId||!options.token)return;
  const access=await app.api.get('api/campaign/access',options);
  if(!active() || access?.campaignId!==campaignId || !access.permissions?.isEditor)return;
  const admin=access.permissions.isGlobalAdmin===true;
  button.hidden=false;
  scope.listen(button,'click',async()=>{
    if(!active())return;
    const host=element('div','');
    root.append(host);
    const dom=host.attachShadow({mode:'open'});
    const css=element('link','');
    css.rel='stylesheet';css.href=new URL('./npc-panel.css',import.meta.url).href;
    const dialog=element('dialog','');
    dialog.style.width='min(780px,95vw)';
    dialog.style.height='min(600px,88dvh)';
    dialog.setAttribute('aria-label','Richieste di automazione');
    const header=element('header',''),identity=element('div','identity');
    identity.append(element('small','overline',campaignId),element('h2','',admin?'Coda della campagna':'Le mie richieste'));
    const close=element('button','close','×');
    close.setAttribute('aria-label','Chiudi');
    close.onclick=()=>dialog.close();
    const refresh=element('button','quiet','Aggiorna');
    const list=element('article','');
    list.setAttribute('aria-live','polite');
    header.append(identity,refresh,close);
    dialog.onclose=()=>{host.remove();button.focus();};
    dialog.append(header,list);
    dom.append(css,dialog);
    dialog.showModal();
    async function show(){
      if(!active()){dialog.close();return;}
      refresh.disabled=true;
      list.replaceChildren(element('p','muted','Caricamento delle richieste…'));
      try{
        const data=await app.api.get(address,{...options,query:{scope:admin?'admin':'mine'}});
        if(!active()||!dialog.open||data?.campaignId!==campaignId)throw Error('Riapri la campagna.');
        list.replaceChildren(element('p','muted',data.requests.length?
          'Apri la scheda per controllare i dettagli. Le proposte approvate rimangono sulla singola scheda.':'Nessuna richiesta aperta. Puoi inviarne una dalla scheda di un NPC.'));
        for(const row of data.requests){
          const line=element('div','candidate');
          const info=element('div','');
          const time=new Date(row.updated).toLocaleString('it-IT',{dateStyle:'short',timeStyle:'short'});
          info.append(element('strong','',row.npc+' · '+row.ability),
            element('p',row.state==='ready'?'connected':'muted',states[row.state]+' · '+time+' · '+row.world));
          const link=element('a','secondary','Apri scheda');
          const url=new URL('../../../../../pages/characters/managed-actor.html',import.meta.url);
          url.search=new URLSearchParams({campaign:campaignId,world:row.world,actor:row.actor,...(row.mine?{richiesta:row.id}:{})});
          link.href=url.href;
          line.append(info,link);
          if(admin&&!row.mine){
            const details=element('button','quiet','Dettagli');
            details.onclick=async()=>{
              if(!active())return;
              details.disabled=true;
              try {
                const result=await app.api.get(address,{...options,query:{scope:'admin',id:row.id}});
                if(!active()||result.campaignId!==campaignId||result.request.id!==row.id)return;
                for(const msg of result.request.history)info.append(element('p','',msg.text));
                info.append(element('p','',result.request.answer?.summary||result.packet.ability.description||'Nessuna nota.'));
              }catch(e){info.append(element('p','bad',e.message));}
            };
            line.append(details);
          }else{
            const cancel=element('button','quiet','Annulla');
            cancel.onclick=async()=>{
              if(!active()||!confirm('Annullare la richiesta per '+row.ability+'?'))return;
              cancel.disabled=true;
              try{
                const {id,version,actor,world}=row;
                await app.api.post(address,{action:'cancel',id,version,actor,world},options);
                await show();
              }catch(e){cancel.disabled=false;info.append(element('p','bad',e.message));}
            };
            line.append(cancel);
          }
          list.append(line);
        }
      }catch(e){list.replaceChildren(element('p','bad','Coda non disponibile. '+e.message));}
      finally{refresh.disabled=false;}
    }
    refresh.onclick=show;
    await show();
  });
}
