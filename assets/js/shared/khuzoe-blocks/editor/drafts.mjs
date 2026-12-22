import { readProject } from './model.mjs';
import { catalog } from '../index.mjs';

// Una chiave per documento. Una modifica concorrente si salva su una copia.
export function draftStore(storage,campaign) {
  const base = 'khuzoe.editor.1.' + catalog.moduleVersion + '.' + encodeURIComponent(campaign) + '.';
  const prefix = base + 'project.';
  const current = base + 'last';
  function load(id) {
    if (!id) return null;
    const raw = storage.getItem(prefix + id);
    if (!raw) return null;
    const {revision,updated,project} = JSON.parse(raw);
    return {id,revision,updated,project:readProject(project)};
  }
  function list() {
    const rows = [];
    for (let i=0;i<storage.length;i++) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const {updated,project} = JSON.parse(storage.getItem(key));
        rows.push({id:key.slice(prefix.length),title:project.title,entry:project.entry,updated});
      } catch { /* Una voce illeggibile non deve impedire di aprire le altre. */ }
    }
    return rows.sort((a,b) => b.updated-a.updated);
  }
  function save(project,origin,{activate=true}={}) {
    const data = readProject(project);
    const previous = origin && load(origin.id);
    const conflict = !!origin && previous?.revision !== origin.revision;
    const id = previous && !conflict ? previous.id : crypto.randomUUID();
    const item = {project:data,updated:Date.now(),revision:crypto.randomUUID()};
    storage.setItem(prefix + id,JSON.stringify(item));
    if (activate) storage.setItem(current,id);
    return {id,revision:item.revision,conflict};
  }
  return {list,load,save,latest:() => load(storage.getItem(current)),select:id => storage.setItem(current,id)};
}
