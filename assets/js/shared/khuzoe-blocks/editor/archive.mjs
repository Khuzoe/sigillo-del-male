import {catalog} from '../index.mjs';
import {createLibrary} from '../simulator/library.mjs';
import {examples} from '../simulator/examples.mjs';

// Il percorso segue il modulo anche quando la wiki è servita da una sottocartella.
const base = new URL('../../../../khuzoe-blocks/' + catalog.moduleVersion + '/',import.meta.url);
export const asset = file => new URL(file,base);

let pending;
export function loadArchive() {
  return pending ??= fetch(asset('archivio.json'),{mode:'same-origin',credentials:'omit'})
    .then(async response => {
      if (!response.ok) throw Error('Archivio Khuzoe non disponibile · ' + response.status);
      const {manifest,directory} = await response.json();
      return {
        manifest,directory,examples,library:createLibrary({manifest,directory,examples}),
        rules:new Map(manifest.rules.map(r=>[r.id,r])),
        events:[...new Set(manifest.rules.map(r=>r.on))].sort()
      };
    }).catch(error => { pending = undefined; throw error; });
}
