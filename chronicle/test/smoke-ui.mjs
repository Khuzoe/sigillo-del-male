import {serve} from '../server.mjs';
import {createRequire} from 'node:module';
import {mkdtempSync,mkdirSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';

const {chromium}=createRequire(import.meta.url)(process.env.CHRONICLE_PLAYWRIGHT||'playwright');
const root=mkdtempSync(join(tmpdir(),'khuzoe-ui-'));
const app=await serve({directory:root,port:0});
const out=resolve('output/chronicle-qa');
mkdirSync(out,{recursive:true});
let browser,page;
try{
  browser=await chromium.launch({executablePath:process.env.CHRONICLE_CHROME,headless:true});
  page=await browser.newPage({viewport:{width:1330,height:875},locale:'it-IT'});
  const errors=[];
  page.on('pageerror',err=>{errors.push(err.message);console.error(err.message)});
  page.on('dialog',d=>d.accept());
  page.setDefaultTimeout(45000);
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(app.url).origin?route.continue():route.abort());
  await page.goto(app.url);
  const click=async(a,v)=>page.locator('[data-a="'+a+'"]'+(v?'[data-v="'+v+'"]':'')).first().click();
  const shot=name=>page.screenshot({path:join(out,name+'.png')});
  const idle=()=>page.locator('#view:not(.busy)').waitFor();
  await page.locator('.hero').waitFor();
  const portrait=page.locator('.brand img');
  assert.equal(await portrait.getAttribute('src'),await page.locator('link[rel="icon"]').getAttribute('href'));
  await portrait.evaluate(img=>img.decode());
  assert.ok(await portrait.evaluate(img=>img.naturalWidth===img.naturalHeight&&img.naturalWidth>=50));
  await portrait.screenshot({path:join(out,'icona-zoe.png')});
  await shot('tavolo');
  await click('go','settings');await click('diagnose');await idle();
  console.log(await page.locator('#test').innerText());
  await shot('settings');
  await click('go','names');await page.locator('.alias input').first().fill('Traccia');
  await page.locator('.alias input').last().fill('Traccia lunga');
  await click('saveAliases');await idle();
  await click('go','memory');await page.locator('#hits').getByText(/di \d+/).first().waitFor();
  await shot('memory');
  await click('go','import');
  if(process.env.CHRONICLE_PDF){
    await page.setInputFiles('#files',process.env.CHRONICLE_PDF);
    await page.fill('#played','2026-12-18');
    await click('ingest');await page.locator('[data-a="manual"]').waitFor();
    await shot('transcript');
    console.log('Pagine PDF',await page.locator('[data-index]').count());
    const [download]=await Promise.all([page.waitForEvent('download'),click('export','txt')]);
    assert.ok(readFileSync(await download.path(),'utf8').includes('Pagina 1'));
    if(!process.env.CHRONICLE_DIARY)await click('go','import');
  }
  if(process.env.CHRONICLE_DIARY){
    if(process.env.CHRONICLE_PDF){
      await page.locator('summary').filter({hasText:'Usa Astra manualmente'}).click();
      const [packet]=await Promise.all([page.waitForEvent('download'),click('export','astra')]);
      assert.match(readFileSync(await packet.path(),'utf8'),/trascrizione.*Pagina 1/);
      await page.setInputFiles('#attach',process.env.CHRONICLE_DIARY);
    }else{
      await page.setInputFiles('#files',process.env.CHRONICLE_DIARY);
      await click('ingest');
    }
    await page.locator('[data-a="approve"]').waitFor();
    await shot('review');
    await click('tab','draft');
    await page.locator('[data-path="title"]').waitFor();
    await click('saveDraft');await idle();
    await click('tab','threads');await click('saveDraft');await idle();
    await click('tab','review');await click('approve');await idle();
    await page.locator('[data-a="undo"]').waitFor();
    const [download]=await Promise.all([page.waitForEvent('download'),click('export','pdf')]);
    await download.saveAs(join(out,'Diario.pdf'));
    assert.equal(readFileSync(join(out,'Diario.pdf')).subarray(0,4).toString(),'%PDF');
    await click('undo');await idle();
    assert.equal(await page.locator('[data-a="undo"]').count(),0);
    await click('go','home');await idle();
    await shot('archive');
  }
  await click('go','import');
  await page.setInputFiles('#files',{name:'Appunti.txt',mimeType:'text/plain',buffer:Buffer.from('La chiave è nel castello.')});
  await click('ingest');await page.locator('[data-a="manual"]').waitFor();
  await page.locator('[data-index] textarea').first().fill('La chiave è nella torre.');
  await click('saveTranscript');await idle();
  await click('manual');
  await page.locator('[data-path="scenes.0.title"]').fill('La torre');
  await page.locator('[data-path="scenes.0.text"]').fill('La torre custodisce la chiave.');
  await click('saveDraft');await idle();await click('tab','review');
  await page.setViewportSize({width:390,height:844});await shot('phone');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);
  console.log('Interfaccia OK');
} catch(err){
  if(page){console.error((await page.locator('#toast').textContent()).slice(0,350));await page.screenshot({path:join(out,'errore.png')})}
  throw err;
}finally{
  await browser?.close();
  await app.close();
  rmSync(root,{recursive:true,force:true,maxRetries:3});
}
