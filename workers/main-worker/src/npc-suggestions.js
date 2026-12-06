import {readAiSettings, renderConfiguredPrompt} from './ai-settings.js';
import {fetchGeneration, readGenerationResponse, readStructuredGeneration, responseMetadata} from "./ai-generation-errors.js";
import {npcVisualReferenceInput} from './npc-visual-reference.js';

const text = {type: "string"};
const object = properties => ({type: "object", properties, required: Object.keys(properties), additionalProperties: false});
const list = items => ({type: "array", items});
export const SUGGESTIONS_SCHEMA = object({
  summary: text,
  visualObservations: list(text),
  strengths: list(text),
  adjustments: list(object({title: text, current: text, proposal: text, reason: text,
    impact: {type: "string", enum: ["stronger", "weaker", "neutral", "uncertain"]}})),
  ideas: list(object({name: text, concept: text, visualLink: text, sheetLink: text, tradeoff: text, generatorPrompt: text})),
  uncertainties: list(text)
});

export function validateSuggestions(report) {
  const check = (value, schema) => {
    if (schema.type === "object") {
      if (!value || typeof value !== "object" || Array.isArray(value)
        || Object.keys(value).some(key => !Object.hasOwn(schema.properties, key))) throw new Error("Analisi non valida.");
      for (const key of schema.required) check(value[key], schema.properties[key]);
    } else if (schema.type === "array") {
      if (!Array.isArray(value) || value.length > 4) throw new Error("Analisi troppo estesa.");
      value.forEach(item => check(item, schema.items));
    } else if (typeof value !== "string" || value.length > 1600 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) throw new Error("Testo dell’analisi non valido.");
    if (schema.enum && !schema.enum.includes(value)) throw new Error("Indicazione dell’impatto non valida.");
  };
  check(report, SUGGESTIONS_SCHEMA);
  if (!report.summary.trim() || report.ideas.length > 3 || report.ideas.some(idea => !idea.name.trim() || !idea.generatorPrompt.trim() || idea.name.length > 120)) throw new Error("Analisi incompleta.");
  return structuredClone(report);
}

export async function generateNpcSuggestions(job, env) {
  const visualInput = await npcVisualReferenceInput(job, env, "high");
  const config = await readAiSettings(env, 'suggestions');
  const response = await fetchGeneration("https://api.openai.com/v1/responses", {
    method: "POST", headers: {Authorization: `Bearer ${env.OPENAI_API_KEY}`, "Content-Type": "application/json"}, signal: AbortSignal.timeout(180000),
    body: JSON.stringify({model:config.model, store: false, max_output_tokens: 6000, reasoning: {effort: "medium"},
      instructions: renderConfiguredPrompt(config),
      input: [{role: "user", content: [
        {type: "input_text", text: JSON.stringify({request: job.details || "Come giocheresti questa creatura al tavolo? Suggerisci i miglioramenti più utili mantenendo il GS e la sua identità.", monster: job.sheet})},
        visualInput
      ]}], text: {format: {type: "json_schema", name: "npc_suggestions", strict: true, schema: SUGGESTIONS_SCHEMA}}
    })
  });
  const data = await readGenerationResponse(response);
  return readStructuredGeneration(data, validateSuggestions, responseMetadata(response));
}
