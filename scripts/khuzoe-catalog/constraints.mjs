// Le unità implicite restano locali all'operazione. Per esempio amount può essere
// un costo, un bonus con segno o persino un codice per una competenza.
export function parameterRules(id, key, types) {
  const numeric = types.some(t => ['integer','number'].includes(t));
  if (key === 'amount' && numeric && /^(hp|health|healing|damage)\./.test(id)) return {unit:'hp'};
  if (key === 'points' && id === 'hp.distribute') return {unit:'hp'};
  if (key === 'hp' && numeric) return {unit:'hp'};
  if (key === 'quantity') return {unit:'items', minimum:0};
  if (key === 'range' || (id === 'item.create' && key === 'long')) return {unit:'ft',minimum:0};
  if (key === 'count' && ['turn.grant','turn.add'].includes(id)) return {unit:'turns',minimum:1};
  if (key === 'maxTargets' || (key === 'count' && ['target.choose','target.random'].includes(id)))
    return {unit:'targets',minimum:0};
  if (id === 'movement.request' && key === 'step') return {unit:'ft',minimum:1};
  if (id === 'movement.request' && key === 'maximum') return {unit:'dice',minimum:0};
  if (id !== 'dice.roll' && numeric && ['sides','faces'].includes(key)) return {unit:'faces',minimum:0};
  if (key === 'count' && ['damage.roll','damage.addDice','damage.self','damage.deal','hp.temporary','healing.grant'].includes(id))
    return {unit:'dice',minimum:0};
  if (key === 'amount' && ['resource.add','resource.spend','resource.reserve','resource.restore'].includes(id))
    return {unit:'uses'};
  if ((id === 'area.create' && ['radius','height','width','length','grow'].includes(key))
      || (id === 'effect.apply' && ['bright','dim'].includes(key))) return { unit:'ft', minimum:0 };
  if (id === 'effect.apply' && key === 'days') return { unit:'d', minimum:0 };
  if (['effect.grant','effect.weapons'].includes(id) && key === 'duration') return { unit:'s', minimum:0 };
  if (id === 'reaction.offer' && key === 'slots') return {
    items:{ types:['object'], properties:{slot:{types:['string'],minLength:1},level:{types:['integer']}} }
  };
  if (id === 'reaction.offer' && key === 'entries') return { items:{types:['object']} };
  if (key === 'feet') return { unit: 'ft',
    ...(!['speed.change','speed.add','sense.change','movement.report'].includes(id) && numeric ? {minimum:0} : {}) };
  if (key === 'seconds' || key === 'milliseconds') return {
    unit: key === 'seconds' ? 's' : 'ms', minimum: 0,
    ...(types.includes('string') ? {pattern:'^[0-9]+$'} : {})
  };
  if (key === 'program') return { format: 'program-id' };
  if (id === 'action.publish') {
    if (key === 'programs') return { items: {types:['string'],format:'program-id'} };
    if (key === 'commands') return { items: {types:['object']} };
  }
  if (id === 'dice.roll') {
    if (['sides','faces'].includes(key)) return { unit:'faces', minimum:2 };
    if (['number','count'].includes(key)) return { unit:'dice', minimum:0 };
    if (key === 'formula') return { minLength:1, pattern:'\\S' };
  }
  if (['resource.pay','resource.refund'].includes(id)) {
    if (key === 'amount') return { unit:'uses', minimum:1 };
    if (key === 'pool') return { minLength:1, pattern:'\\S' };
  }
  if (id === 'choice.index' && key === 'labels') return {items:{types:['string']}};
  if (id === 'choice.index' && key === 'indices') return {items:{types:['integer'],minimum:0}};
  if (id === 'choice.one' && key === 'choices') return {items:{types:['string','integer']}};
  return {};
}
export function transactions(id) {
  if (id === 'resource.pay') return { compensation:'resource.refund', confirmation:'flow.commit' };
  return {};
}
export function variantRules(id, fields) {
  if (id === 'hp.confirm') return { resultEnum:['restore','report',null] };
  if (id === 'movement.request') return { resultRule:'distance' };
  if (id === 'activity.use' && fields.includes('consume')) {
    if (fields.length === 1) return { parameters:{ consume:{types:['object'], properties:{
      spellSlot:{types:['boolean']}, resources:{types:['boolean']}, action:{types:['boolean']}
    }} } };
    return { parameters:{consume:{types:['boolean']}} };
  }
  if (id === 'choice.pick' && fields.includes('owner')) return { parameters:{labels:{types:['array']}} };
  if (id === 'resource.reserve' && fields.includes('reaction') && fields.includes('item')) return { returns:['boolean'] };
  if (id === 'resource.reserve' && fields.length === 1 && fields.includes('slot'))
    return { parameters:{slot:{types:['string']}} };
  if (id === 'reaction.offer') {
    if (fields.includes('slots')) return { returns:['string','null'], resultRule:'slot' };
    if (fields.includes('entries')) return { returns:['object','null'], resultRule:'limited' };
    return { returns:['boolean'] };
  }
  if (id === 'choice.index') return { resultRule:'index' };
  if (id === 'choice.one') return { resultRule:'choice' };
  if (id === 'number.request') return { resultRule:'range' };
  if (id === 'roll.add' && fields.includes('value')) return { returns:['boolean'] };
  if (id === 'resource.pay' && fields.includes('pool')) return { returns:['boolean'] };
  return {};
}
