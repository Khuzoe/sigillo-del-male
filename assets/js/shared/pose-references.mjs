export function poseReferencePicker(host, phase, onChange) {
    const files = [];
    host.classList.add("npc-pose-references");
    host.innerHTML = `<summary>Immagini di riferimento per l’${phase}</summary>
        <label>Aggiungi immagini <input type="file" accept="image/png,image/jpeg,image/webp" multiple></label>
        <small>Fino a 3 PNG, JPEG o WebP, massimo 12 MB complessivi.${phase === 'hover' ? ' L’idle scelto guida la transizione.' : ''}</small>
        <div data-list></div><p data-error role="status" hidden></p>
        <label class="npc-avatar-generator__orientation" data-mode hidden><input type="checkbox" checked> Includi anche l’avatar</label>`;
    const fileInput = host.querySelector('[type=file]'), keepAvatar = host.querySelector('[type=checkbox]');
    const list = host.querySelector('[data-list]'), error = host.querySelector('[data-error]');
    fileInput.onchange = () => {
        const next = [...fileInput.files];
        fileInput.value = '';
        const all = [...files.map(entry => entry.file), ...next];
        const valid = all.length <= 3 && all.every(file => file.size > 0 && ['image/webp','image/jpeg','image/png'].includes(file.type))
            && all.reduce((sum, file) => sum + file.size, 0) <= 12 * 1024 * 1024;
        error.hidden = valid;
        if (!valid) { error.textContent = 'Scegli al massimo 3 immagini PNG, JPEG o WebP entro 12 MB in totale.'; return; }
        for (const file of next) files.push({file, note:''});
        render();
    };
    function render() {
        list.replaceChildren();
        for (const entry of files) {
            const row = document.createElement('div'), label = document.createElement('label');
            const note = document.createElement('input'), remove = document.createElement('button');
            label.textContent = entry.file.name;
            note.type = 'text'; note.maxLength = 500; note.placeholder = 'Cosa riprendere (facoltativo)';
            note.value = entry.note; note.oninput = () => { entry.note = note.value; };
            remove.type = 'button'; remove.textContent = 'Rimuovi';
            remove.setAttribute('aria-label', 'Rimuovi ' + entry.file.name);
            remove.onclick = () => { files.splice(files.indexOf(entry), 1); render(); };
            label.append(note); row.append(label, remove); list.append(row);
        }
        host.querySelector('[data-mode]').hidden = !files.length;
        if (!files.length) keepAvatar.checked = true;
        onChange();
    }
    return {
        get hasFiles() { return files.length > 0; },
        clear() {
            files.length = 0;
            error.hidden = true;
            render();
        },
        update(supported, disabled) {
            host.hidden = !supported;
            for (const control of host.querySelectorAll('input,button')) control.disabled = disabled || !supported;
        },
        async upload(send) {
            if (host.hidden || !files.length) return {};
            const poseReferences = [];
            for (const entry of files) {
                if (!entry.uploadId) entry.uploadId = (await send(entry.file)).uploadId;
                if (!entry.uploadId) throw new Error('Caricamento del riferimento non confermato.');
                poseReferences.push({uploadId:entry.uploadId, note:entry.note.trim()});
            }
            return {poseReferences, replaceAvatar:!keepAvatar.checked};
        }
    };
}
