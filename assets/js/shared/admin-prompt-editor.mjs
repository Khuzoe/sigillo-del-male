import {parsePrompt, renderConfiguredPrompt} from './ai-prompt-template.mjs?v=20261217-anatomia';

const labels = {
    anatomy:'Controllo anatomico automatico per il formato scelto. Resta attivo anche se togli il segnaposto.',
    purpose:'Tipo di immagine e composizione', limit:'Caratteri disponibili nel campo',
    name:'Nome del personaggio', description:'Descrizione del personaggio', direction:'Indicazioni del DM',
    references:'Riferimenti visivi', target:'Rettangolo da modificare', width:'Larghezza in pixel',
    height:'Altezza in pixel', count:'Numero totale di immagini', data:'Dati della capacità',
    concept:'Immagine di riferimento', portrait:'Avatar originale', landscape:'Formato orizzontale',
    token:'Token della mappa', optional:'Riferimenti aggiuntivi', properties:'Modalità proprietà',
    add:'Solo nuove proprietà', single:'Singolo capitolo'
};
const dataLabels = {'item-art':'Dati dell’oggetto', 'drop-art':'Dati del bottino', 'dossier-art':'Dati del capitolo', 'skill-icon':'Dati del nodo'};
const conditions = {
    character:['Per un personaggio', 'Per gli altri soggetti'],
    concept:['Con immagine di riferimento', 'Senza immagine di riferimento'],
    portrait:['Con avatar originale', 'Senza avatar originale'],
    landscape:['Formato orizzontale (16:9)', 'Formato verticale (9:16)'],
    token:['Con token della mappa', 'Senza token della mappa'],
    direction:['Con indicazioni del DM', 'Senza indicazioni del DM'],
    references:['Con riferimenti visivi', 'Senza riferimenti visivi'],
    optional:['Con riferimenti aggiuntivi', 'Senza riferimenti aggiuntivi'],
    properties:['Quando si lavora sulle proprietà', 'Quando si rivede il testo'],
    add:['Quando si aggiungono soltanto proprietà', 'Quando è ammessa la revisione'],
    single:['Revisione di un capitolo', 'Creazione dei capitoli dagli appunti']
};
const labelFor = (id, name) => (name === 'data' && dataLabels[id]) || labels[name] || name;
function conditionLabel(id, name, op) {
    const titles = id === 'npc-avatar' && name === 'concept'
        ? ['Con un concept del personaggio', 'Senza un concept del personaggio']
        : conditions[name] || ['Con ' + labelFor(id, name), 'Senza ' + labelFor(id, name)];
    return titles[op === '#' ? 0 : 1];
}

const guides = {
    'image-prompt':['Migliora le indicazioni visive prima di generare un’immagine. Il risultato è una bozza modificabile.', 'Lascia che il carattere guidi la posa, la prospettiva e la luce. Riprendi i tratti distintivi dell’avatar.'],
    'npc-avatar': ['Crea il primo ritratto di un NPC a partire dalla sua descrizione.', 'Illumina il volto di lato e scegli uno sfondo dai colori tenui.'],
    'npc-token': ['Trasforma il ritratto del nuovo NPC in una pedina per la mappa.', 'Lascia un po’ di spazio tra le corna e il bordo della pedina.'],
    'actor-avatar': ['Usa il ritratto esistente per creare una nuova immagine dello stesso personaggio.', 'Conserva i colori del costume e cambia leggermente la posa.'],
    'actor-token': ['Ricrea la pedina da mappa di un personaggio già presente.', 'Mantieni gli occhi ben visibili anche quando la pedina è piccola.'],
    'npc-idle': ['Crea il ritratto a riposo del personaggio, visibile prima che il mouse passi sulla scheda.', 'Usa una posa rilassata, con lo sguardo appena rivolto verso chi osserva.'],
    'npc-hover': ['Parte dalla posa a riposo e crea l’immagine che appare quando il mouse passa sul personaggio.', 'Fai voltare leggermente il personaggio verso chi guarda. Mantieni la luce della posa a riposo.'],
    'actor-card': ['Crea la fascia illustrata con nome e ritratto per la card di Foundry.', 'Lascia più spazio attorno ai nomi lunghi.'],
    ability: ['Propone una capacità per l’NPC usando i dati della sua scheda.', 'Descrivi in una frase quando conviene usare la capacità in combattimento.'],
    'native-ability': ['Prepara una nuova capacità per la scheda Foundry dell’NPC.', 'Inizia la descrizione con il bersaglio e la portata.'],
    'edit-ability': ['Rivede una capacità già presente sulla scheda Foundry.', 'Dividi in due paragrafi l’attivazione e gli effetti.'],
    sheet: ['Rivede o traduce le parti della scheda NPC scelte dal DM.', 'Mantieni i nomi propri nella lingua originale.'],
    suggestions: ['Legge la scheda dell’NPC e suggerisce al DM come usarlo al tavolo.', 'Inizia dalla prima azione che la creatura potrebbe fare in combattimento.'],
    translation: ['Traduce il nome e la descrizione di una capacità.', 'Traduci “saving throw” con “tiro salvezza”.'],
    'ability-icon': ['Disegna l’icona che rappresenta una capacità dell’NPC.', 'Metti a fuoco un solo gesto, ben riconoscibile anche in miniatura.'],
    'skill-icon': ['Disegna l’icona di un nodo dell’albero delle capacità.', 'Usa una sagoma semplice e un colore dominante.'],
    tree: ['Rivede insieme i nodi selezionati di un albero delle capacità.', 'Usa lo stesso termine per gli effetti condivisi da più nodi.'],
    'node-revise': ['Riscrive il testo di un livello già presente nell’albero.', 'Metti il costo di attivazione nella prima frase.'],
    'node-create': ['Trasforma gli appunti del DM in un nuovo nodo dell’albero.', 'Scegli un nome breve e facile da ricordare al tavolo.'],
    'item-text': ['Rivede il passaggio selezionato nella descrizione di un oggetto.', 'Dividi in paragrafi distinti gli effetti che si attivano in momenti diversi.'],
    'item-review': ['Rivede i testi di un oggetto e le sue proprietà.', 'Descrivi prima ciò che vedono i giocatori quando raccolgono l’oggetto.'],
    'item-art': ['Illustra un oggetto per l’inventario.', 'Rendi distinguibili il legno e il metallo anche in miniatura.'],
    'drop-text': ['Scrive una breve descrizione di un materiale ricavato da un NPC.', 'Dedica la prima frase all’aspetto e la seconda alla consistenza.'],
    'drop-art': ['Illustra il singolo oggetto ricavato dall’NPC.', 'Metti in evidenza la trama del materiale.'],
    dossier: ['Organizza gli appunti in capitoli o rivede un capitolo del dossier.', 'Usa titoli brevi che citino il luogo o il personaggio al centro del capitolo.'],
    'dossier-art': ['Illustra una scena, un luogo o un oggetto raccontato nel capitolo.', 'Privilegia un dettaglio della scena che il lettore possa riconoscere nel testo.'],
    tile: ['Modifica la zona selezionata di un’immagine della mappa.', 'Riprendi la direzione delle ombre già presenti attorno alla zona selezionata.'],
    walls: ['Traccia i muri strutturali sulla mappa per importarli in Foundry.', 'Lascia liberi i passaggi tra due stanze.']
};

export function exampleValues(id, full) {
    if (id === 'image-prompt') return full
        ? {purpose:'Ritratto a riposo, testa e spalle o dettaglio equivalente. Comunica il temperamento con postura e sguardo. Conserva lo stile dell’avatar e lascia spazio al movimento. Sagoma isolata su trasparenza.',limit:500,character:true,portrait:true,closeup:true}
        : {purpose:'Ritratto fantasy a figura intera dalla descrizione. Scegli una posa che riveli il ruolo e una prospettiva che ne valorizzi la presenza. Rispetta il formato e lascia un margine attorno alla figura.',limit:1500,character:true,portrait:false,figure:true};
    const name = 'Livia', description = 'Custode del faro, con un mantello blu.';
    const direction = id === 'tile' ? 'Aggiungi una scala di pietra.' : full ? 'Solleva la lanterna.' : 'None.';
    const item = {item:'Lanterna del faro', description:'Ottone e vetro azzurro.'};
    const data = {
        'item-art':item, 'drop-art':{npc:name, ...item},
        'dossier-art':{dossierCharacter:name, title:'Il faro', chapter:'Livia accende il faro mentre Elio ormeggia la barca.', direction:'La luce sul mare.'}
    };
    const imageNumber = {'npc-idle':3, 'npc-hover':3, 'npc-token':2, tile:2}[id] || 1;
    const reference = {image:imageNumber, note:'Riprendi la forma della lanterna.'};
    if (id === 'npc-avatar') Object.assign(reference, {use:'character concept'});
    if (id === 'npc-token') Object.assign(reference, {use:'token frame', note:'Riprendi il bordo in ottone.'});
    if (id === 'tile') Object.assign(reference, {name:'Scala in pietra', use:'Riprendi la forma dei gradini.'});
    const references = id === 'dossier-art' ? [{image:1,source:'dossier avatar',subject:name},{image:2,source:'uploaded reference',label:'Elio'}] : [reference];
    return {
        name:id === 'actor-card' ? name : JSON.stringify(name), description:JSON.stringify(description),
        direction:id === 'actor-avatar' || id === 'tile' ? direction : JSON.stringify(direction),
        ...(id.startsWith('npc-') && !full && {direction:''}),
        data:JSON.stringify(data[id] || {ability:{name:'Luce guida', description:'Illumina il sentiero.'}}),
        references:id === 'tree' ? Number(full) : full ? JSON.stringify(references) : '', width:1024, height:768,
        target:JSON.stringify({x:128,y:96,width:256,height:192}), count:full ? 2 : 1,
        token:full, portrait:full, landscape:full, concept:full, optional:Number(full), properties:full ? 'add' : '', add:full, single:full
    };
}

const scenarios = {
    'image-prompt':['Avatar di un NPC', 'Posa a riposo'],
    'npc-hover':['Solo posa a riposo', 'Posa a riposo, avatar e richiesta di sollevare la lanterna'],
    'npc-idle':['Solo ritratto', 'Ritratto, token e richiesta di sollevare la lanterna'],
    'npc-avatar':['Ritratto verticale dalla descrizione', 'Ritratto orizzontale con concept'],
    'actor-avatar':['Ritratto verticale', 'Ritratto orizzontale con indicazioni'],
    dossier:['Organizza gli appunti', 'Rivedi un singolo capitolo'],
    'item-review':['Rivedi i testi', 'Aggiungi nuove proprietà']
};

export function mountPromptEditor(root, onEdit) {
    const el = key => root.querySelector('[data-ai-' + key + ']');
    const source = el('prompt'), notes = el('instructions'), error = el('error'), scenario = el('scenario');
    let entry, allowed;

    function updatePreview() {
        try {
            if (!source.value.trim()) throw new Error('Scrivi il prompt di base prima di salvare.');
            const config = {prompt:source.value, instructions:notes.value, anatomy:entry.anatomy};
            el('preview').textContent = renderConfiguredPrompt(config, exampleValues(entry.id, scenario.value === 'full'), allowed);
            error.hidden = true;
        } catch (issue) {
            error.textContent = issue.message; error.hidden = false;
            el('preview').textContent = 'Correggi il prompt di base per leggere l’esempio.';
        }
    }

    function describeTags(parts) {
        const list = el('tags');
        list.replaceChildren();
        const unique = new Map(parts.filter(p => p.name && p.op !== '/').map(p => [p.text, p]));
        for (const {op, name, text} of unique.values()) {
            const tag = document.createElement('dt'), meaning = document.createElement('dd');
            tag.textContent = op ? text + ' … {{/' + name + '}}' : text;
            meaning.textContent = op ? conditionLabel(entry.id, name, op) : labelFor(entry.id, name);
            list.append(tag, meaning);
        }
        el('help').hidden = !unique.size;
    }

    for (const field of [notes, source]) field.oninput = () => { updatePreview(); onEdit(); };
    scenario.onchange = updatePreview;
    return {
        select(selected, draft) {
            entry = selected;
            const parts = parsePrompt(entry.defaults.prompt);
            allowed = new Set(parts.filter(p => p.name).map(p => p.name));
            const [purpose, example] = guides[entry.id] || [entry.label, 'Scrivi una preferenza per questo generatore.'];
            el('purpose').textContent = purpose;
            notes.placeholder = 'Esempio: ' + example;
            notes.value = draft.instructions ?? '';
            source.value = draft.prompt;
            const options = scenarios[entry.id] || ['Senza opzioni facoltative', 'Con le opzioni facoltative'];
            options.forEach((text, i) => { scenario.options[i].textContent = text; });
            scenario.value = 'basic';
            el('scenario-field').hidden = !parts.some(p => p.op === '#' || p.op === '^');
            for (const details of root.querySelectorAll('details')) details.open = false;
            describeTags(parts);
            updatePreview();
            if (!error.hidden) el('advanced').open = true;
        },
        get valid() { return error.hidden; }
    };
}
