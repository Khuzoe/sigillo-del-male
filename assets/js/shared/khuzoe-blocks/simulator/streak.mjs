import {createStreakCounter} from '../streak.mjs';

export const presets = [
  ['Primo attacco',[]],
  ['Dopo un colpo a segno',[{hit:true}]],
  ['Dopo un colpo e un mancato',[{hit:true},{hit:false}]],
  ['Dopo un cambio di bersaglio',[{hit:true},{hit:true,target:'B'}]],
  ['Dopo un cambio di turno',[{hit:true,turn:'precedente'}]]
];

function checkRow(row,keys) {
  if (!row || typeof row !== 'object' || Array.isArray(row)
    || Object.keys(row).some(k => !keys.includes(k) ||
      (k !== 'hit' && k !== 'previous' && (typeof row[k] !== 'string' || !row[k].trim()))))
    throw TypeError('counter.streak · verifica gli identificativi in input.sequence.');
}

// I dati dello scenario rappresentano tentativi precedenti, mai il risultato
// deciso dal blocco. Ogni nuova simulazione riparte dagli stessi fatti.
export function simulateStreak(sequence = {}) {
  const ids = ['attacker','target','turn','event'];
  checkRow(sequence,[...ids,'previous']);
  const {previous = [],attacker = 'a',target = 'A',turn = 'corrente',event = 'ora'} = sequence;
  if (!Array.isArray(previous) || previous.length > 256)
    throw TypeError('counter.streak · input.sequence.previous ammette fino a 256 tentativi.');
  const history = previous.map((attempt,i) => {
    checkRow(attempt,[...ids,'hit','family']);
    if (typeof attempt.hit !== 'boolean') throw TypeError('counter.streak · esito hit mancante nel tentativo ' + (i+1));
    return {attacker,target,turn,event:'prima-' + i,...attempt};
  });
  const counters = new Map();
  return args => {
    const {family,threshold} = args;
    if (!counters.has(family)) {
      const record = createStreakCounter();
      for (const attempt of history)
        record({threshold,family:attempt.family ?? family,hit:attempt.hit},attempt);
      counters.set(family,record);
    }
    return counters.get(family)(args,{attacker,target,turn,event});
  };
}
