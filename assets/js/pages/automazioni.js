(() => {
  const app = window.CriptaApp;
  app.onPageReady('automazioni',async () => {
    const scope = app.createPageScope('automazioni');
    const root = document.getElementById('ka');
    if (!root) return;
    const message = root.querySelector('#ka-notice');
    if (!['localhost','127.0.0.1','[::1]'].includes(location.hostname)) {
      message.textContent = 'Gli strumenti per le automazioni sono disponibili soltanto nella wiki locale.';
      return;
    }
    try {
      const { mount } = await import('../shared/khuzoe-blocks/editor/app.mjs');
      if (!scope.signal.aborted && root.isConnected) await mount(root,scope,app);
    } catch (e) {
      message.hidden = false;
      message.textContent = 'Apertura non riuscita. ' + e.message;
    }
  });
})();
