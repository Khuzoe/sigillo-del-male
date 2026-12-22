// Casi dimostrativi dell’SDK 0.56.2. Le risposte sono dati di prova in ordine
// di chiamata per operazione. La logica viene eseguita dai programmi originali.
export const examples = [
  {
    id: 'gear.flash',
    title: 'Flash of Genius',
    subtitle: 'Reazione a un tiro',
    description: 'Accetta la reazione del possessore e prova a far uscire il bersaglio dai 30 piedi prima della seconda verifica.',
    input: { kind: 'save', modifier: 4, uses: 1 },
    labels: { kind: 'Tipo di tiro', modifier: 'Modificatore di Intelligenza', uses: 'Usi disponibili' },
    replies: {
      'token.within': [true, true],
      'reaction.offer': [true],
      'resource.reserve': [true],
      'roll.add': [true]
    },
    expected: true
  },
  {
    id: 'ongoing.heat.contact',
    title: 'Heat Metal',
    subtitle: 'Scelta dopo i danni',
    description: 'Prova a trattenere l’oggetto e cambia l’esito del tiro salvezza su Costituzione per vedere quando resta il contatto.',
    input: { damage: 9, level: 2 },
    labels: { damage: 'Danni già subiti', level: 'Livello di lancio' },
    replies: { 'choice.pick': ['hold'], 'save.roll': [true], 'effect.apply': [true] },
    expected: true
  },
  {
    id: 'combat.flourish',
    title: 'Blade Flourish',
    subtitle: 'Scelta prima dei danni',
    description: 'Scegli lo stile e confronta il dado gratuito da 1d6 con la spesa di un uso di Ispirazione Bardica.',
    input: { hits: 1, master: true, remaining: 3, formula: '1d10' },
    labels: {
      hits: 'Bersagli colpiti', master: 'Master’s Flourish disponibile',
      remaining: 'Usi di Ispirazione Bardica', formula: 'Dado di Ispirazione Bardica'
    },
    replies: { 'choice.pick': ['mobile', 'inspiration'], 'turn.valid': [true], 'resource.reserve': [true] },
    expected: { style: 'mobile', formula: '1d10', paid: true }
  },
  {
    id: 'combat.flourish.result',
    title: 'Blade Flourish',
    subtitle: 'Esito del dado extra',
    description: 'Con un 6 verifica la spinta di 11 piedi dello stile mobile, poi prova lo stile difensivo o tagliente.',
    input: { style: 'mobile', amount: 6, type: 'slashing' },
    labels: { style: 'Stile scelto', amount: 'Risultato del dado extra', type: 'Tipo di danno' },
    replies: { 'movement.push': [true] }
  },
  {
    id: 'party.stride-hit',
    title: 'Colpo Fulmineo',
    subtitle: 'Movimento prima del colpo',
    description: 'Dichiara 35 piedi di movimento per aggiungere 3d6 e riprova con una distanza inferiore a 10 piedi.',
    input: {
      proficiency: 4, intelligence: 3, hit: true, melee: true,
      thrown: false, ready: true, inCombat: true, type: 'slashing'
    },
    labels: {
      proficiency: 'Bonus di competenza', intelligence: 'Modificatore di Intelligenza',
      hit: 'Colpo a segno', melee: 'Attacco in mischia', thrown: 'Arma lanciata',
      ready: 'Capacità disponibile', inCombat: 'In combattimento', type: 'Tipo di danno'
    },
    replies: {
      'movement.request': [{ feet: 35 }],
      'state.current': [true],
      'damage.addDice': [true],
      'roll.execute': [true]
    },
    expected: true
  },
  {
    id: 'combat.stones-endurance',
    title: 'Stone’s Endurance',
    subtitle: 'Riduzione dei danni',
    description: 'Accetta la reazione e verifica che un totale di 11 sul tiro di riduzione prevenga al massimo gli 8 danni in arrivo.',
    input: { amount: 8, remaining: 1, modifier: 3 },
    labels: { amount: 'Danni in arrivo', remaining: 'Usi disponibili', modifier: 'Modificatore di Costituzione' },
    replies: {
      'reaction.offer': [true], 'reaction.ready': [true], 'reaction.reserve': [true],
      'dice.roll': [11], 'damage.prevent': [true]
    },
    expected: true
  },
  {
    id: 'spell.harm',
    title: 'Harm',
    subtitle: 'Danno necrotico',
    description: 'Verifica che il tiro di 14d6 produca una richiesta di danno con il limite minimo di 1 PF e prova a indicare un tiro già risolto.',
    input: { rolled: false },
    labels: { rolled: 'Tiro già risolto' },
    replies: { 'target.resolve': [1], 'dice.roll': [47] },
    expected: true
  },
  {
    id: 'standard.spell.2024.fireball',
    title: 'Fireball',
    mapPreset: {shape:'circle',size:20},
    subtitle: 'Livello di lancio · 2024',
    description: 'Sposta il centro della sfera e prova un tiro salvezza diverso per ogni creatura coinvolta.',
    input: { level: 5, dc: 16 },
    labels: { level: 'Livello di lancio', dc: 'CD del tiro su Destrezza' },
    replies: {}
  },
  {
    id: 'native.burning-hands',
    title: 'Mani Brucianti',
    subtitle: 'Cono · un tiro salvezza a testa',
    description: 'Indica la direzione del cono. Tira una sola volta i danni e scegli come va la salvezza di ciascun bersaglio.',
    mapPreset: {shape:'cone',size:15},
    input: {nativeHandled:false,level:1,dc:15},
    labels: {nativeHandled:'Già risolto dal sistema',level:'Livello di lancio',dc:'CD del tiro su Destrezza'},
    replies: {'dice.roll':[12],'save.roll':[false,true]},
    iterations: {'target.each':[[{},{}]]},
    expected: true
  },
  {
    id: 'recipe.medic',
    title: 'Healer',
    subtitle: 'Cura di un bersaglio · 2014',
    description: 'Verifica la cura di un alleato con 5 Dadi Vita e imposta il totale del tiro comprensivo del bonus.',
    input: {},
    labels: {},
    replies: { 'target.read': [5], 'dice.roll': [13] },
    expected: true
  },
  {
    id: 'spell.negative-energy-flood.target',
    title: 'Negative Energy Flood',
    subtitle: 'PF temporanei a un non morto',
    description: 'Imposta 33 come risultato di 5d12 e verifica la richiesta di 16 PF temporanei dopo l’arrotondamento per difetto.',
    input: { kind: 'undead' },
    labels: { kind: 'Tipo di creatura' },
    replies: { 'dice.roll': [33] }
  },
  {
    id: 'recipe.use.subclass.31',
    title: 'Zealous Presence',
    subtitle: 'Conferma e rimborso',
    description: 'Rifiuta la conferma dopo l’addebito per ottenere un solo rimborso, poi accettala per concedere il vantaggio agli alleati.',
    input: {},
    labels: {},
    replies: { 'flow.active': [true, true, true, true], 'resource.pay': [true], 'flow.commit': [false] },
    expected: false
  },
  {
    id: 'response.recipient',
    title: 'Destinatario della reazione',
    subtitle: 'Scelta automatica del giocatore',
    description: 'Svuota l’elenco dei giocatori assegnati online e verifica se la proposta si chiude quando il possessore è offline.',
    input: {
      assigned: true, assignedOnline: ['possessore'],
      explicit: true, explicitOnline: ['possessore'],
      playerOwned: true, ownersOnline: ['possessore', 'alleato'], gm: 'arbitro'
    },
    labels: {
      assigned: 'Personaggio assegnato', assignedOnline: 'Giocatori assegnati online',
      explicit: 'Proprietà esplicita', explicitOnline: 'Proprietari espliciti online',
      playerOwned: 'Controllato dai giocatori', ownersOnline: 'Proprietari online', gm: 'ID del GM'
    },
    replies: {},
    expected: 'possessore'
  }
]
