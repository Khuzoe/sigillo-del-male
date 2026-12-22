// Vincoli sui dati di catalogAction dell'SDK 0.56.2. I nomi delle operazioni
// seguono scripts/blocks/catalog.mjs, i campi seguono scripts/engine/core.mjs
// e i validatori degli adattatori. Le regole di gioco restano nei programmi.
const object = (properties, optional = []) => ({
  types: ['object'], properties, optional, additionalProperties: false
});
const positiveInt = { types: ['integer'], minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const feet = { types: ['number'], unit:'ft', exclusiveMinimum: 0 };
const seconds = { ...positiveInt, unit:'s' };
const empty = object({});
const status = object({ status: { types: ['string'], enum: ['dead', 'prone'] } });

// engine/dae.mjs · Lo stato ammette numeri o riferimenti predefiniti.
const binding = { types: ['number', 'string'], pattern: '^\\$(?:caster|abilityModifier|undead)$' };
const state = { amount: binding, speed: binding, casterUuid: binding, undead: binding };
const change = {
  ...object({
    field: { types: ['string'], enum: [
      'wisdomSaveAdvantage', 'deathSaveAdvantage', 'immunity', 'conditionImmunity',
      'opacity', 'dimLight', 'flightSpeed'
    ] },
    type: { types: ['string'], enum: ['add', 'override', 'upgrade'] },
    value: { types: ['string'] },
    feet
  }, ['type', 'value', 'feet']),
  exactlyOne: ['value', 'feet']
};
const effect = object({
  kind: { types: ['string'], minLength: 1 },
  seconds,
  changes: { types: ['array'], minItems: 1, items: change },
  state: object(state, Object.keys(state)),
  concentration: { types: ['boolean'] },
  expires: { types: ['string'], enum: ['turnStartSource'] }
}, ['state', 'concentration', 'expires']);

const params = {
  // engine/midi.mjs
  'reaction.spend': empty,
  'status.apply': status,
  'status.confirm': status,
  'target.advise': object({ maximum: positiveInt }),
  'damage.replaceDie': object({ faces: { types: ['integer'], enum: [4, 6, 8, 10, 12, 20] } }),
  'damage.chooseBonus': object({
    formula: { types: ['string'], pattern: '^[1-9][0-9]?d(?:4|6|8|10|12|20)$' },
    types: { types: ['array'], minItems: 1, items: { types: ['string'], pattern: '^[a-z]+$' } }
  }),
  'movement.push': object({ feet }),
  // engine/dae.mjs
  'effect.attach': effect,
  'concentration.end': empty,
  // engine/services.mjs
  'resource.chooseDistribution': empty,
  'resource.applyDistribution': empty,
  'hp.temporaryFromDamage': empty,
  'hp.increase': object({
    baseLevel: positiveInt, base: positiveInt, perLevel: positiveInt, seconds
  })
};

export function nestedRules(id, key) {
  if (key === 'params' && Object.hasOwn(params, id)) return params[id];
  if (id === 'resource.applyDistribution' && key === 'cost') return { enum: ['selectedUses'] };
}
