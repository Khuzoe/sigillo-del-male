(() => {
  const app = window.CriptaApp;
  app.onPageReady('automazioni',async () => {
    const scope = app.createPageScope('automazioni');
    const root = document.getElementById('ka');
    if (!root) return;
    const message = root.querySelector('#ka-notice');
    if (app.auth?.getToken?.()) {
      import('../shared/khuzoe-blocks/editor/request-list.mjs').then(({mountRequests}) => mountRequests(root,scope,app))
        .catch(() => { /* L’editor resta disponibile anche senza coda. */ });
    }
    try {
      const { mount } = await import('../shared/khuzoe-blocks/editor/app.mjs?v=2');
      if (!scope.signal.aborted && root.isConnected) await mount(root,scope,app);
    } catch (e) {
      message.hidden = false;
      message.textContent = 'Apertura non riuscita. ' + e.message;
    }
  });
})();
