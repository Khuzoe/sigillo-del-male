import { catalog,checkManifest } from '../index.mjs';
import { createLibrary } from '../simulator/library.mjs';
import { examples } from '../simulator/examples.mjs';
import { readScenario } from '../simulator/session.mjs';
import { mountEditor } from './editor.mjs';

export async function mount(root,scope,app) {
  const $ = id => root.querySelector('#ka-' + id);
  const local = file => new URL('../output/khuzoe-blocks/' + file,location.href);
  const views = ['editor','catalogo','simulatore'];
  const alive = () => !scope.signal.aborted && root.isConnected;
  let editor, loading, archive, timer;
  let simReady = false, busy = false, pending = null;
  const frames = new Map();
  function notice(message = '',error = false) {
    clearTimeout(timer);
    $('notice').textContent = message;
    $('notice').hidden = !message;
    $('notice').classList.toggle('ka-problem',error);
    if (message && !error) timer = setTimeout(() => { $('notice').hidden = true; },4000);
  }
  const fail = e => { if (alive()) notice(e.message ?? String(e),true); };
  const npc = $('npc');
  if (npc) {
    npc.hidden = false;
    scope.listen(npc,'click',async () => {
      if (busy) return notice('Termina la simulazione prima di aprire un NPC.',true);
      npc.disabled = true;
      try {
        const {openNpcPanel} = await import('./npc-panel.mjs');
        if (alive()) await openNpcPanel({app,anchor:npc});
      } catch (e) { fail(e); }
      finally { npc.disabled=false; }
    });
  }
  function loadArchive() {
    if (!archive) {
      const load = async name => {
        const response = await fetch(local(catalog.moduleVersion + '/' + name + '.json'),{signal:scope.signal});
        if (!response.ok) throw Error('Archivio locale non disponibile · ' + response.status);
        return response.json();
      };
      archive = Promise.all([load('manifest'),load('directory')]).then(([manifest,directory]) => ({
        library:createLibrary({manifest,directory,examples}),
        rules:new Map(manifest.rules.map(r => [r.id,r])),
        events:[...new Set(manifest.rules.map(r => r.on))].sort()
      })).catch(e => { archive = null; throw e; });
    }
    return archive;
  }
  async function getEditor() {
    if (!loading) loading = mountEditor({root,$,scope,notice,loadArchive,app,
      campaign:document.documentElement.dataset.campaign || 'default',
      simulate:(plan,title) => send({type:'khuzoe:simulate',scenario:plan,title})
    }).then(e => editor = e).catch(e => { loading = null; throw e; });
    return loading;
  }
  function ensureFrame(view) {
    if (frames.has(view)) return;
    const frame = document.createElement('iframe');
    const src = local(view + '.html');
    src.searchParams.set('wiki','1');
    frame.title = view === 'catalogo' ? 'Catalogo dei blocchi' : 'Simulatore delle automazioni';
    frame.src = src.href;
    frames.set(view,frame);
    $(view).append(frame);
  }
  function show(view) {
    if (!views.includes(view)) view = 'editor';
    if (!alive()) return;
    const next = new URL(location.href);
    next.hash = view;
    if (next.href !== location.href) history.replaceState(history.state,'',next);
    for (const name of views) $(name).hidden = name !== view;
    for (const tab of root.querySelectorAll('[data-view]'))
      tab.setAttribute('aria-pressed',String(tab.dataset.view === view));
    app.navigation.refresh();
    app.navigation.close();
    notice();
    if (view === 'editor') getEditor().catch(fail);
    else ensureFrame(view);
  }
  function flush() {
    if (!pending || !simReady) return;
    frames.get('simulatore').contentWindow.postMessage(pending,location.origin);
    pending = null;
  }
  function send(message) {
    if (busy) { show('simulatore'); notice('Termina o interrompi la prova in corso prima di sostituirla.',true); return; }
    pending = message;
    show('simulatore');
    flush();
  }
  scope.listen(window,'message',async event => {
    if (!alive() || event.origin !== location.origin || !event.source) return;
    const sim = event.source === frames.get('simulatore')?.contentWindow;
    const fromCatalog = event.source === frames.get('catalogo')?.contentWindow;
    if (!sim && !fromCatalog) return;
    const data = event.data;
    try {
      if (sim && data?.type === 'khuzoe:sim-ready') { simReady = true; flush(); }
      if (sim && data?.type === 'khuzoe:busy') busy = data.busy === true;
      if (sim && data?.type === 'khuzoe:sim-error') notice(String(data.message),true);
      if (sim && data?.type === 'khuzoe:open-editor') {
        const plan = readScenario(data.scenario);
        if (plan.draft) checkManifest(plan.draft);
        const instance = await getEditor();
        await instance.openScenario(plan,data.title);
        show('editor');
      }
      if (fromCatalog && data?.type === 'khuzoe:add') {
        const instance = await getEditor();
        show('editor');
        instance.insert(data.op);
      }
      if (fromCatalog && data?.type === 'khuzoe:lookup') send({type:'khuzoe:lookup',op:data.op});
    } catch (e) { fail(e); }
  });
  scope.listen(document,'click',event => {
    if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return;
    const tab = event.target.closest('[data-local-automations] a[data-page],#ka [data-view]');
    if (!tab) return;
    const view = tab.dataset.view ?? tab.hash.slice(1);
    if (!views.includes(view)) return;
    event.preventDefault();
    show(view);
  },{capture:true});
  scope.listen(window,'hashchange',() => show(location.hash.slice(1)));
  const removeGuard = app.navigation.addLeaveGuard('automazioni',() => {
    if (editor?.unsaved()) return 'La bozza ha modifiche non salvate. Uscire dalla pagina?';
    if (busy) return 'Una simulazione è ancora in corso. Uscire dalla pagina?';
    return false;
  });
  scope.signal.addEventListener('abort',() => { clearTimeout(timer); removeGuard(); },{once:true});
  show(location.hash.slice(1));
}
