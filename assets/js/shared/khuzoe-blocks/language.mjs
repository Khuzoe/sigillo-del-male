// "json" indica un valore JSON nel linguaggio, "inferred" il tipo derivato dai rami.
const op = (id, label, operands, result, description, variadic = false) => ({
  id, label, description, operands, result, minArgs:operands.length,
  maxArgs:variadic ? 64 : operands.length, variadic
});
const compare = ['number','number'];
const binary = ['json','json'];
export const operators = [
  op('eq','Uguale',binary,'boolean','Confronta senza conversioni di tipo. Oggetti e liste sono confrontati per identità.'),
  op('ne','Diverso',binary,'boolean','Confronta la disuguaglianza stretta.'),
  op('lt','Minore',compare,'boolean','Il primo numero è minore del secondo.'),
  op('lte','Minore o uguale',compare,'boolean','Il primo numero non supera il secondo.'),
  op('gt','Maggiore',compare,'boolean','Il primo numero supera il secondo.'),
  op('gte','Maggiore o uguale',compare,'boolean','Il primo numero è almeno pari al secondo.'),
  op('not','Negazione',['json'],'boolean','Inverte il valore logico.'),
  op('add','Somma',['number'],'number','Somma i termini.',true),
  op('sub','Sottrazione',compare,'number','Sottrae il secondo termine dal primo.'),
  op('mul','Prodotto',['number'],'number','Moltiplica i fattori.',true),
  op('div','Divisione',compare,'number','Divide il primo termine per il secondo. Il risultato deve essere finito.'),
  op('min','Minimo',['number'],'number','Seleziona il numero più piccolo.',true),
  op('max','Massimo',['number'],'number','Seleziona il numero più grande.',true),
  op('floor','Arrotonda per difetto',['number'],'integer','Arrotonda verso il basso.'),
  op('ceil','Arrotonda per eccesso',['number'],'integer','Arrotonda verso l’alto.'),
  op('abs','Valore assoluto',['number'],'number','Restituisce la grandezza senza segno.'),
  op('round','Arrotonda',['number'],'integer','Arrotonda all’intero più vicino, a parità verso il maggiore.'),
  op('startsWith','Inizia con',binary,'boolean','Verifica un prefisso. Restituisce falso per argomenti non testuali.'),
  op('includes','Contiene',binary,'boolean','Cerca un elemento in una lista o del testo in una stringa. Altrimenti restituisce falso.'),
  op('length','Lunghezza',['json'],'integer','Conta elementi o unità UTF-16. Per altri valori restituisce zero.'),
  op('and','Tutte vere',['json'],'boolean','Si ferma al primo valore falso.',true),
  op('or','Almeno una vera',['json'],'boolean','Si ferma al primo valore vero.',true),
  op('if','Se e altrimenti',['json','json','json'],'inferred','Valuta solo il ramo selezionato dalla prima espressione.'),
  op('coalesce','Primo valore presente',['json'],'inferred','Restituisce il primo valore diverso da null, oppure null.',true),
  op('fold','Accumula',['array','json','json'],'inferred','Parte dal secondo argomento. Nella terza espressione sono disponibili $row, $memo e $index.')
];
export const instructions = [
  { id:'guard', label:'Verifica condizione', required:['test'], optional:['otherwise'], as:'forbidden',
    parameters:{test:'json',otherwise:'json'}, result:'early-exit', description:'Se il test è falso, esce con il valore alternativo se presente.' },
  { id:'set', label:'Memorizza valore', required:['value'], optional:[], as:'required',
    parameters:{value:'json'}, result:'inferred', description:'Assegna il valore a una nuova variabile della regola.' },
  { id:'return', label:'Restituisci risultato', required:['value'], optional:[], as:'forbidden',
    parameters:{value:'json'}, result:'exit', description:'Conclude il programma e restituisce il valore.' }
];
export const syntax = {
  $ref:{ type:'string', maxLength:256, roots:['input','as'], foldLocals:['$row','$memo','$index'], missing:null },
  $calc:{ type:'string', arguments:'args', operatorTable:'operators' },
  when:{ type:'json', description:'Salta il passaggio se il valore è falso.' },
  as:{ type:'string', pattern:'^[a-zA-Z][a-zA-Z0-9_]{0,63}$', unique:true, reserved:['input','constructor','prototype','__proto__'] },
  rollback:{ type:'string', requires:['as','guard'], description:'Compensa una prenotazione riuscita rimasta senza conferma, con gli stessi argomenti.' },
  commit:{ const:true, requires:['as','guard'], excludes:['when','rollback'], description:'Conferma la prenotazione pendente salvo rifiuto esplicito.' }
};
export const limits = { rules:10000, stepsPerRule:128, nesting:32, dataDepth:40, dataNodes:100000, textLength:65536 };
