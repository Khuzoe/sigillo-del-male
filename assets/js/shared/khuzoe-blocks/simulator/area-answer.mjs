import { termText } from '../game-text.mjs';
import { $, node, button } from './view.mjs';
import { rollDice } from './choices.mjs';
import { defaultAreaRoll, formula, MAX_DAMAGE, readAreaRoll, resolveAreaRoll } from './area-roll.mjs';

export function areaAnswer(q,send) {
  const {args,targets} = q;
  const {total,saves} = readAreaRoll(q.suggested ?? defaultAreaRoll(args,targets));
  const dice = formula(args);
  const panel = $('inspector');
  panel.className = 'wait';
  panel.replaceChildren(node('div',termText(args.type) + ' · ' + (targets.length === 1 ? '1 bersaglio' :
    targets.length + ' bersagli'),'eyebrow'),node('h3','Un tiro per tutti'));
  const box = node('div',undefined,'answer area-answer');
  const label = node('label','Danni totali');
  const field = node('input');
  field.type = 'number';
  field.min = '0'; field.max = String(MAX_DAMAGE); field.step = '1';
  field.value = String(total);
  const line = node('div',undefined,'area-dice');
  label.append(field);
  const info = node('small',q.available ? 'Esiti già impostati. Puoi cambiarli.' :
    'La prova parte dal danno medio e da salvezze di esempio. Puoi cambiarli.');
  const roll = button('Tira ' + dice,() => {
    const rolled = rollDice('dice.roll',{formula:dice});
    if (!rolled) { error.textContent = 'Scrivi il totale dei danni.'; return; }
    field.value = String(Math.max(0,rolled.value));
    info.textContent = rolled.dice.join(' + ') + (rolled.bonus ? ' · bonus ' + rolled.bonus : '') +
      ' = ' + field.value;
    update();
  },'','gem');
  line.append(label,roll);
  box.append(line,info,node('strong',termText(args.save) + ' · CD ' + args.dc,'area-save'),
    node('p',args.half ? 'Chi supera il tiro salvezza subisce metà danni.' :
      'Chi supera il tiro salvezza evita i danni.'));
  const controls = targets.map(({id,name}) => {
    const row = node('div',undefined,'area-recipient');
    const head = node('div');
    const preview = node('output');
    preview.setAttribute('aria-label','Danni per ' + name);
    head.append(node('strong',name),preview);
    const group = node('div',undefined,'area-options');
    group.setAttribute('role','group');
    group.setAttribute('aria-label','Tiro salvezza di ' + name);
    const choices = [false,true].map(ok => {
      const b = button(ok ? 'Superato' : 'Fallito',() => {
        saves[id] = ok;
        update();
      },ok ? 'passed' : 'failed');
      group.append(b);
      return b;
    });
    row.append(head,group);
    box.append(row);
    return {id,choices,preview};
  });
  const error = node('div',undefined,'warn');
  error.id = 'answerError';
  error.setAttribute('role','alert');
  const submit = button('Conferma danni',() => {
    const answer = update();
    if (!answer) return;
    for (const b of box.querySelectorAll('button')) b.disabled = true;
    send(answer);
  },'suggested','check');
  function update() {
    const answer = {total:field.valueAsNumber,saves};
    let results;
    error.textContent = '';
    try {
      if (!field.value || !field.checkValidity()) throw Error('Inserisci danni interi tra 0 e 1.000.000.');
      results = resolveAreaRoll(args,targets,answer);
    } catch (e) { error.textContent = e.message; }
    for (const [i,{id,choices,preview}] of controls.entries()) {
      choices.forEach((b,index) => b.setAttribute('aria-pressed',String(saves[id] === (index === 1))));
      preview.textContent = results ? results[i].damage + (results[i].damage === 1 ? ' danno' : ' danni') : '—';
    }
    return results ? readAreaRoll(answer) : null;
  }
  field.oninput = () => {
    info.textContent = 'Totale inserito a mano.';
    update();
  };
  box.append(submit,error);
  panel.append(box);
  update();
}
