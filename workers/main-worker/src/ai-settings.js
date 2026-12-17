import {aiCatalog, IMAGE_MODEL} from './ai-catalog.js';
import {parsePrompt} from '../../../assets/js/shared/ai-prompt-template.mjs';
import {imageQualityLevels, localModelIds} from '../../../assets/js/shared/ai-model-catalog.mjs';
export {resolveImageQuality} from '../../../assets/js/shared/ai-model-catalog.mjs';
export {renderPrompt, renderConfiguredPrompt} from '../../../assets/js/shared/ai-prompt-template.mjs';

const keyFor = id => '_private/ai-settings/' + id + '.json';
const validModelId = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(id);
const privateResponse = (data, status, cors) => Response.json(data, {status, headers: {...cors, 'Cache-Control':'private, no-store'}});

export async function handleAiModels(request, env, cors) {
  const local = notice => {
    const models = localModelIds(Object.keys(aiCatalog).map(id => defaultsFor(env, id)));
    return privateResponse({source:'local', models, notice}, 200, cors);
  };
  if (request.method !== 'GET') return privateResponse({error:'Metodo non supportato.'}, 405, cors);
  if (!env.OPENAI_API_KEY) return local('La chiave OpenAI del Worker non è configurata.');
  try {
    const result = await fetch('https://api.openai.com/v1/models', {
      headers: {Authorization:'Bearer ' + env.OPENAI_API_KEY}, signal:AbortSignal.timeout(8000), redirect:'manual'
    });
    if (result.status === 401 || result.status === 403) {
      const body = await result.json().catch(() => null);
      const issue = body?.error;
      const missingScope = /insufficient[_ ]permissions?|missing[_ ]scopes?|insufficient[_ ]scopes?/i.test(
        [issue?.code, issue?.type, issue?.message].join(' ')
      );
      if (issue?.code === 'invalid_api_key' || (result.status === 401 && !missingScope)) {
        return local('OpenAI ha rifiutato l’autenticazione. Verifica la chiave configurata nel Worker.');
      }
      return local('OpenAI ha negato la lettura del catalogo. Controlla il permesso «List models» della chiave e del suo ruolo nel progetto.');
    }
    if (!result.ok) return local('Il catalogo OpenAI è temporaneamente indisponibile.');
    const {data} = await result.json();
    if (!Array.isArray(data)) return local('OpenAI ha restituito un catalogo illeggibile.');
    const today = new Date().toISOString().slice(0, 10);
    const ids = data.filter(row => validModelId(row?.id) && (!row.shutdown_date || row.shutdown_date > today)).map(row => row.id);
    return privateResponse({source:'openai', models:[...new Set(ids)].sort()}, 200, cors);
  } catch {
    return local('Impossibile leggere il catalogo OpenAI.');
  }
}

function defaultsFor(env, id) {
  const {model, prompt} = aiCatalog[id];
  return {model: id === 'walls' ? env.ASSETS_WALL_MODEL || model : model, prompt, instructions:'', ...(model === IMAGE_MODEL && {quality:''})};
}

export async function readAiSettings(env, id) {
  const object = await env.MEDIA_BUCKET?.get(keyFor(id));
  const overrides = object ? await object.json() : {};
  const defaults = defaultsFor(env, id);
  const {baseQuality, anatomy} = aiCatalog[id];
  return {...defaults, ...overrides, ...(baseQuality && {baseQuality}), ...(anatomy && {anatomy}),
    revision: object?.etag || '', defaults};
}

export async function handleAiSettings(request, env, cors) {
  const response = (data, status = 200) => privateResponse(data, status, cors);
  const fail = (error, status = 400) => response({error}, status);
  if (!env.MEDIA_BUCKET) return fail('Archivio delle impostazioni non disponibile.', 503);
  if (request.method === 'GET') {
    const entries = await Promise.all(Object.entries(aiCatalog).map(async ([id, {group, label, model}]) =>
      ({id, group, label, modelFamily:model === IMAGE_MODEL ? 'image' : 'responses', ...await readAiSettings(env, id)})));
    return response({entries});
  }
  if (request.method !== 'PUT') return fail('Metodo non supportato.', 405);
  const raw = await request.text();
  if (raw.length > 90000) return fail('Richiesta troppo lunga.', 413);
  let data;
  try { data = JSON.parse(raw); } catch { return fail('JSON non valido.'); }
  if (typeof data?.id !== 'string' || !Object.hasOwn(aiCatalog, data.id)) return fail('Generatore sconosciuto.');
  const {id, model, prompt, revision} = data;
  if (typeof revision !== 'string' || (revision && !/^[a-f0-9]{32}$/i.test(revision))) return fail('Revisione non valida.');
  if (!validModelId(model)) return fail('Identificativo modello non valido.');
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 32000) return fail('Il prompt deve contenere da 1 a 32.000 caratteri.');
  if (data.instructions !== undefined && (typeof data.instructions !== 'string' || data.instructions.length > 4000)) {
    return fail('Le istruzioni aggiuntive possono contenere fino a 4.000 caratteri.');
  }
  const defaults = defaultsFor(env, id);
  const allowed = new Set(parsePrompt(defaults.prompt).map(part => part.name).filter(Boolean));
  try { parsePrompt(prompt, allowed); } catch (error) { return fail(error.message); }
  const overrides = {};
  // Preserve fields omitted by earlier versions of the editor.
  const image = Object.hasOwn(defaults, 'quality');
  const readPrevious = data.instructions === undefined || (image && data.quality === undefined);
  const previous = readPrevious && revision ? await readAiSettings(env, id) : defaults;
  const instructions = data.instructions ?? previous.instructions;
  if (!image && data.quality !== undefined) return fail('La qualità si applica ai generatori di immagini.');
  if (image) {
    const quality = data.quality === undefined ? previous.quality : data.quality;
    if (quality !== '' && !imageQualityLevels(model).includes(quality)) return fail('Scegli una qualità disponibile per il modello immagine selezionato.');
    if (quality) overrides.quality = quality;
  }
  if (instructions) overrides.instructions = instructions;
  if (prompt !== defaults.prompt) overrides.prompt = prompt;
  if (model !== defaults.model) overrides.model = model;
  const saved = await env.MEDIA_BUCKET.put(keyFor(id), JSON.stringify(overrides), {
    onlyIf: revision ? {etagMatches: revision} : new Headers({'If-None-Match':'*'}),
    httpMetadata: {contentType:'application/json'}
  });
  if (!saved) return fail('Questa configurazione è cambiata. Ricarica la versione salvata prima di modificarla.', 409);
  return response({revision: saved.etag});
}
