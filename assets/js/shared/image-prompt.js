// Shared by the wiki image tools. A suggestion is transient until the user applies
// it to the original field. Only that field's existing handler can start an image.
(() => {
    'use strict';
    const valueOf = input => typeof input === 'function' ? input() : input;
    const visible = text => String(text ?? '').split(/\b(?:segreto|segreti|nota|note)\s+(?:del\s+|per\s+il\s+)?DM\s*:/i)[0]
        .replace(/%%[\s\S]*?(?:%%|$)/g, '').trim();

    function attach(field, options) {
        if (!field) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'astra-improve';
        button.innerHTML = '<i aria-hidden="true" class="fa-solid fa-wand-magic-sparkles"></i> Migliora con Astra';
        button.title = 'Prepara un prompt modificabile con una chiamata AI di testo';
        button.setAttribute('aria-haspopup','dialog');
        if (options.container) options.container.append(button);
        else (field.closest('label') || field).after(button);
        button.addEventListener('click', () => {
            if (field.matches(':disabled') || field.readOnly || document.querySelector('dialog.astra-review')) return;
            review(field, options);
        });
        return button;
    }

    function review(field, options) {
        const owner = field.closest('dialog');
        const original = field.value;
        // A saved image job can prefill the field with a complete, outdated prompt.
        const restored = Boolean(original && original === valueOf(options.previousDirection));
        const limit = field.maxLength > 0 ? Math.min(field.maxLength, 1500) : 1500;
        const campaign = options.campaign || window.CriptaApp.campaigns.currentId();
        const kind = valueOf(options.kind);
        const actor = valueOf(options.actor);
        const useAvatar = Boolean(actor && (valueOf(options.useAvatar) ?? true));
        const context = [valueOf(options.context)].flat().filter(text => typeof text === 'string').map(visible).filter(Boolean).join('\n').slice(0,8000);
        const controller = new AbortController();
        const dialog = document.createElement('dialog');
        dialog.className = 'astra-review';
        dialog.setAttribute('aria-labelledby','astra-title');
        dialog.innerHTML = `
            <header><span>ASTRA</span><button type="button" data-cancel aria-label="Chiudi">×</button></header>
            <h2 id="astra-title">Rivedi il prompt</h2>
            <p data-subject></p>
            <details><summary>Testo originale</summary><p data-original></p></details>
            <label for="astra-draft">Prompt modificabile</label>
            <textarea id="astra-draft" rows="8" spellcheck="true"></textarea>
            <div class="astra-info"><span role="status" aria-live="polite"></span><small></small></div>
            <p class="astra-note">L’immagine verrà generata solo con il comando del generatore. Formato e stile impostati restano attivi.</p>
            <footer>
                <button type="button" data-retry title="Richiedi una nuova versione usando il testo modificato">Rielabora</button>
                <button type="button" data-copy>Copia</button>
                <button type="button" data-discard>Annulla</button>
                <button type="button" data-apply>Usa prompt</button>
            </footer>`;
        const el = s => dialog.querySelector(s);
        const area = el('textarea'), retry = el('[data-retry]'), apply = el('[data-apply]');
        const status = (text, error = false) => {
            el('[role=status]').textContent = text;
            el('[role=status]').classList.toggle('is-error',error);
        };
        el('[data-subject]').textContent = [valueOf(options.title), actor?.name].filter(Boolean).join(' · ');
        el('[data-original]').textContent = original;
        el('details').hidden = !original;
        area.value = restored ? '' : original;
        // For portraits, an untouched suggestion is an alternative, not a new user instruction.
        let portraitInput = area.value;
        const direction = () => options.previousDirection ? portraitInput : area.value;
        let busy = false, reuse;
        if (options.previousDirection) retry.title = 'Chiedi una variante dalle tue indicazioni o modifica la bozza per rielaborarla';
        if (restored) {
            el('summary').textContent = 'Testo precedente · escluso dalla nuova proposta';
            reuse = document.createElement('button');
            reuse.type = 'button';
            reuse.textContent = 'Riprendi testo';
            reuse.onclick = () => {
                if (busy) return;
                area.value = original;
                area.dispatchEvent(new Event('input'));
                el('summary').textContent = 'Testo precedente';
                el('details').open = false;
                area.focus();
            };
            el('details').append(reuse);
        }
        function controls() {
            area.readOnly = busy;
            const size = area.value.trim().length;
            el('small').textContent = size + ' / ' + limit;
            el('small').classList.toggle('is-error',size > limit);
            apply.disabled = busy || !size || size > limit;
            retry.disabled = busy || direction().trim().length > 2000;
            if (reuse) reuse.disabled = busy;
            el('[data-copy]').disabled = busy || !size;
            dialog.setAttribute('aria-busy',String(busy));
        }
        async function improve() {
            if (busy) return;
            busy = true;
            controls();
            status('Astra sta preparando il prompt…');
            try {
                const token = options.token || window.CriptaDiscordAuth?.getToken?.();
                if (!token) throw new Error('Accedi alla wiki per usare Astra.');
                const url = new URL(window.CriptaApp.urls.api('api/ai/image-prompt'), location.href);
                url.searchParams.set('campaign',campaign);
                const response = await fetch(url, {
                    method:'POST', cache:'no-store',
                    headers:{Authorization:'Bearer ' + token, 'Content-Type':'application/json'},
                    signal:AbortSignal.any([controller.signal,AbortSignal.timeout(100000)]),
                    body:JSON.stringify({kind, context, limit, direction:visible(direction()), useAvatar,
                        ...(actor && {actor:{worldId:actor.worldId,actorId:actor.actorId}}),
                        ...(options.itemId && {itemId:options.itemId})})
                });
                const data = await response.json().catch(() => null);
                if (!response.ok || !data?.prompt) throw new Error(data?.error || 'Astra non è disponibile. Il testo originale è al sicuro.');
                if (controller.signal.aborted) return;
                area.value = data.prompt;
                status(area.value.length > limit ? 'Accorcia il testo prima di usarlo.' : 'Puoi rifinire la proposta o chiedere una nuova versione.');
                area.focus();
                area.setSelectionRange(0,0);
            } catch (error) {
                if (!controller.signal.aborted) status(error.name === 'TimeoutError' ? 'Attesa scaduta. Nessun nuovo tentativo automatico.' : error.message,true);
            } finally { busy = false; controls(); }
        }
        const close = () => { controller.abort(); if (dialog.open) dialog.close(); dialog.remove(); };
        owner?.addEventListener('close', close, {once:true,signal:controller.signal});
        dialog.addEventListener('cancel', event => {event.preventDefault(); close();});
        el('[data-cancel]').onclick = el('[data-discard]').onclick = close;
        area.oninput = () => {
            portraitInput = area.value;
            controls();
            status(area.value.trim().length > limit ? 'Testo troppo lungo.' : '');
        };
        retry.onclick = improve;
        el('[data-copy]').onclick = async () => {
            try { await navigator.clipboard.writeText(area.value); status('Prompt copiato.'); }
            catch { area.select(); status('Testo selezionato. Usa il comando Copia.'); }
        };
        apply.onclick = () => {
            if (busy || apply.disabled) return;
            if (!field.isConnected || field.matches(':disabled') || field.value !== original || kind !== valueOf(options.kind)) {
                status('Il campo è cambiato. Copia il prompt e riapri il generatore.',true);
                return;
            }
            field.value = area.value.trim();
            field.dispatchEvent(new Event('input',{bubbles:true}));
            field.dispatchEvent(new Event('change',{bubbles:true}));
            close();
            field.focus();
        };
        document.body.append(dialog);
        dialog.showModal();
        improve();
    }
    window.CriptaImagePrompt = {attach};
})();
