import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import puppeteer from 'puppeteer';

const files = ['image-prompt','actor-card','npc-generator','npc-avatar-generator','npc-poses','npc-drop-generator','npc-ability-icons','npc-ability-generator'];
const styles = ['npc-avatar-generator','npc-ability-icons','npc-ability-generator','npc-generator','image-prompt'];
const root = new URL('../',import.meta.url);
const browser = await puppeteer.launch({headless:true,pipe:true});
try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    await page.setRequestInterception(true);
    page.on('request', async r => {
        const {origin,pathname} = new URL(r.url());
        if (origin !== 'https://wiki.test') return r.abort();
        if (pathname === '/') return r.respond({contentType:'text/html',body:
            '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
            styles.map(name => '<link rel="stylesheet" href="/assets/css/components/'+name+'.css">').join('')+
            files.map(name => '<script src="/assets/js/shared/'+name+'.js"></script>').join('')+'<body></body>'});
        if (!/^\/assets\/(?:js|css)\/[a-zA-Z0-9_./-]+\.(?:m?js|css)$/.test(pathname)) return r.abort();
        const body = await readFile(new URL(pathname.slice(1),root),'utf8').catch(()=>null);
        if (!body) return r.abort();
        return r.respond({contentType:pathname.endsWith('.css')?'text/css':'text/javascript',body});
    });
    await page.setViewport({width:375,height:790});
    await page.goto('https://wiki.test/');
    await page.evaluate(async () => {
        window.CriptaApp = {urls:{api:p=>new URL(p,location.href).href},campaigns:{currentId:()=> 'demo'}};
        window.CriptaDiscordAuth = {getToken:()=> 'mock'};
        window.qa = {prompts:[], images:[], args:{actor:{worldId:'world',actorId:'alice',name:'Alice',media:{avatar:{path:'pic.webp'}}},token:'mock'}};
        window.fetch = async (url,opt={})=>{
            if(opt.method!=='POST') return Response.json({enabled:true,hasAvatar:true,canSync:true,canGenerateIdle:true,
                supportsIdleDirection:true,optionsVersion:1,tokenGenerationVersion:1,version:1,tokenTransparencyVersion:1,supportedResolutions:['high','medium'],
                supportedQualities:['high','medium'],job:qa.previousJob,jobs:[],items:[{name:'Lampo',id:'s',active:true,type:'feat'}]});
            const b=JSON.parse(opt.body);
            if(new URL(url).pathname==='/api/ai/image-prompt'){
                qa.prompts.push(b);
                if(qa.fail)return Response.json({error:'Errore simulato'},{status:502});
                if(qa.delay) await new Promise(resolve=>{qa.release=resolve;});
                return Response.json({prompt:qa.long?'x'.repeat(1600):'Una lancia dorata'});
            }
            qa.images.push(b);
            return Response.json({job:null});
        };
        await CriptaActorCard.open(qa.args);
    });
    const begin = async (btn='.astra-improve')=>{
        await page.click(btn);
        await page.waitForSelector('dialog.astra-review[aria-busy=false]');
    };
    const close = async () => {
        await page.click('.astra-review [data-discard]');
        await page.waitForSelector('.astra-review',{hidden:true});
    };
    await page.type('[data-actor-card] textarea','La mia idea');
    await begin();
    assert.equal(await page.$eval('.astra-review',el=>el.scrollWidth<=el.clientWidth+1),true);
    assert.deepEqual(await page.evaluate(()=>[qa.prompts[0].kind,qa.images.length]),['actor-card',0]);
    await close();
    assert.equal(await page.$eval('[data-actor-card] textarea',el=>el.value),'La mia idea');
    await page.evaluate(()=>{qa.fail=true;});
    await begin();
    assert.equal(await page.$eval('.astra-review textarea',el=>el.value),'La mia idea');
    assert.match(await page.$eval('.astra-review [role=status]',el=>el.textContent),/simulato/);
    await page.evaluate(()=>{qa.fail=false;qa.long=true;});
    await page.click('[data-retry]');
    await page.waitForSelector('.astra-review[aria-busy=false]');
    assert.equal(await page.$eval('.astra-review [data-apply]',el=>el.disabled),true);
    await close();
    await page.evaluate(()=>{qa.long=false;qa.delay=true;});
    await page.click('.astra-improve');
    await page.waitForSelector('.astra-review[aria-busy=true]');
    await close();
    await page.evaluate(()=>{qa.release();qa.delay=false;});
    assert.equal(await page.$eval('[data-actor-card] textarea',el=>el.value),'La mia idea');
    await begin();
    await page.$eval('.astra-review textarea',el=>{el.value='Mia modifica';el.dispatchEvent(new Event('input',{bubbles:true}));});
    await page.click('.astra-review [data-apply]');
    assert.equal(await page.evaluate(()=>qa.images.length),0);
    await page.click('[data-actor-card] [data-generate]');
    assert.deepEqual(await page.evaluate(()=>qa.images.map(r=>r.direction)),['Mia modifica']);
    await page.click('[data-actor-card] [data-close]');
    await page.setViewport({width:1280,height:940});
    await page.evaluate(()=>CriptaNpcGenerator.open({worlds:['world']}));
    await page.waitForSelector('[name=avatarDirection]:enabled');
    assert.equal(await page.$$eval('[data-npc-generator] .astra-improve', list=>list.length),4);
    await page.type('[name=name]','Leonora');
    await page.type('[name=description]','Descrizione originale');
    await begin('[data-npc-generator] .astra-improve');
    await page.click('.astra-review [data-apply]');
    assert.deepEqual(await page.evaluate(()=>['description','avatarDirection','tokenDirection'].map(key=>document.querySelector('[name='+key+']').value)),['Descrizione originale','Una lancia dorata','']);
    await page.click('[data-npc-generator] [data-close]');
    // Exercise real wiki controls, including dynamically loaded forms and per-row prompts.
    const check = async (target, expected, index=0) => {
        await page.waitForFunction(([selector,i]) => {
            const b=document.querySelectorAll('dialog[open] .astra-improve')[i];
            return b?.offsetWidth && document.querySelector(selector+':enabled');
        },{},[target,index]);
        await page.evaluate(i=>document.querySelectorAll('dialog[open] .astra-improve')[i].click(),index);
        await page.waitForSelector('dialog.astra-review[aria-busy=false]');
        assert.equal(await page.evaluate(()=>qa.prompts.at(-1).kind),expected);
        await page.click('.astra-review [data-apply]');
        assert.equal(await page.$eval(target,el=>el.value),'Una lancia dorata',expected);
    };
    const leave = async () => {
        await page.evaluate(()=>document.querySelector('dialog[open] [data-close]').click());
        await page.waitForSelector('dialog[open]',{hidden:true});
    };
    // Opening a previous image job should not turn its equipment list into a new request.
    const history = 'Mezza armatura +1, scudo +2, bacchetta, amuleto e mantello.';
    await page.evaluate(text=>{
        qa.previousJob={id:'old',status:'failed',details:text,idleDirection:text,poseDirection:text};
        CriptaAvatarGenerator.open({...qa.args,referenceUrl:'data:,'});
    },history);
    await page.waitForSelector('[data-avatar-generator] [data-details]:enabled');
    const latest = () => page.evaluate(()=>qa.prompts.at(-1));
    await begin();
    assert.equal((await latest()).direction,'');
    assert.equal(await page.$eval('.astra-review [data-original]',el=>el.textContent),history);
    await begin('.astra-review [data-retry]');
    assert.equal((await latest()).direction,'');
    await page.click('.astra-review summary');
    await page.click('.astra-review details button');
    assert.equal(await page.$eval('.astra-review textarea',el=>el.value),history);
    await begin('.astra-review [data-retry]');
    assert.equal((await latest()).direction,history);
    const gesture = 'Si gira di scatto verso il mare.';
    await page.$eval('.astra-review textarea',(el,text)=>{el.value=text;el.dispatchEvent(new Event('input'));},gesture);
    await begin('.astra-review [data-retry]');
    assert.equal((await latest()).direction,gesture);
    await begin('.astra-review [data-retry]');
    assert.equal((await latest()).direction,gesture);
    await close();
    assert.equal(await page.$eval('[data-details]',el=>el.value),history);
    await page.$eval('[data-details]',(el,text)=>{el.value=text;el.dispatchEvent(new Event('input'));},gesture);
    await begin();
    assert.equal((await latest()).direction,gesture);
    await close();
    await leave();
    await page.evaluate(()=>CriptaNpcPoses.open({...qa.args,resolveMedia:()=>'',referenceUrl:'data:,'}));
    await page.waitForFunction(()=>document.querySelector('[data-npc-poses] [data-direction]:enabled')?.value===qa.previousJob.poseDirection);
    await check('[data-npc-poses] [data-direction]','npc-hover',1);
    assert.equal((await latest()).direction,'');
    assert.equal((await latest()).context,'');
    await leave();
    await page.evaluate(()=>{delete qa.previousJob;});
    for(const [name,field,kind] of [
        ['CriptaAvatarGenerator','[data-details]','actor-avatar'],
        ['CriptaTokenGenerator','[data-details]','actor-token'],
        ['CriptaDropGenerator','[data-drop-generator] [data-direction]','drop-art'],
        ['CriptaNpcPoses','[data-idle-direction]','npc-idle'],
        ['CriptaAbilityIcons','[data-direction=s]','ability-icon'],
        ['CriptaAbilityGenerator','[data-icon-direction]','ability-icon']
    ]) {
        await page.evaluate(async n=>{
            await window[n].open({...qa.args, resolveMedia:()=>'',referenceUrl:'data:,'});
            if(n==='CriptaAbilityGenerator') document.querySelector('[data-with-icon]').click();
        },name);
        await check(field,kind);
        if (['actor-avatar','actor-token','npc-idle'].includes(kind)) {
            const prompt = await page.evaluate(()=>qa.prompts.at(-1));
            assert.equal(prompt.useAvatar,true);
            assert.deepEqual(prompt.actor,{worldId:'world',actorId:'alice'});
        }
        if(name==='CriptaNpcPoses')await check('[data-npc-poses] [data-direction]','npc-hover',1);
        await leave();
    }
    await page.evaluate(async()=>{
        const {openDossierWriter}=await import('/assets/js/shared/dossier-writer.mjs');
        const profile={...qa.args.actor,blocks:[{id:'one',title:'Castello',type:'lore',text:'Fiamme %%PRIVATE%%',visibility:'public'}]};
        openDossierWriter({profile,renderChapter:b=>b.text,applyDecoration:()=>{},pendingImages:new Map(),hasAvatar:true,illustrateId:'one',isEditor:true,campaign:'demo',token:'mock'});
    });
    await check('[data-dossier-writer] [data-direction]','dossier-art',1);
    assert.doesNotMatch(await page.evaluate(()=>qa.prompts.at(-1).context),/PRIVATE/);
    await page.select('select[data-target]',':paper');
    await check('[data-notes]','paper');
    assert.match(await page.evaluate(()=>qa.prompts.at(-1).context),/Castello/);
    await page.select('select[data-target]',':engraving');
    await check('[data-notes]','engraving');
    assert.deepEqual(await page.evaluate(()=>[qa.prompts.at(-1).useAvatar,qa.prompts.at(-1).context]),[true,'']);
    await leave();
    for(const kind of ['skill-icon','item-art','item-effect-icon']){
        await page.evaluate(async k=>{
            const {openSkillNodeGenerator}=await import('/assets/js/shared/skill-node-generator.mjs');
            openSkillNodeGenerator({treeKey:'tree-test',treeName:'Test',accountId:'user',campaignId:'demo',token:'mock',
                catalogItem:k!=='skill-icon',target:{id:k,level:0,name:'Lancia',description:'Lancia lucente',mode:k==='item-effect-icon'?'effect-icon':'icon'}});
        },kind);
        await check('[data-field=direction]',kind);
        await leave();
    }
    assert.equal(await page.evaluate(()=>qa.images.length),1);
    await page.evaluate(async () => {
        const {openSkillTreeReview}=await import('/assets/js/shared/skill-tree-review.mjs');
        await openSkillTreeReview({tree:{name:'Fiamme',nodes:[{name:'Ira'}]},entries:[{name:'Ira',key:'fire',level:0,nodeId:'a1',description:'Fuoco'}],
            treeKey:'flames',campaignId:'demo',accountId:'user',token:'mock',snapshot:'1',resolveIcon:()=>''});
        document.querySelector('[data-tree-review] [data-icons]').click();
    });
    await check('[data-art-style]','tree-icons');
    assert.deepEqual(errors,[]);
    console.log('Astra UI: preview, edit, cancel, errors, late response, length, manual generation and public description OK');
} finally { await browser.close(); }
