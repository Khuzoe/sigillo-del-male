# Mappa dei legami

Apri **Campagna → Mappa dei legami** per partire dall’ultima sessione pubblicata. In **Sessioni**, il collegamento in fondo a ogni resoconto pubblico o per giocatori apre la mappa su quel capitolo.

## Consultazione

- Seleziona un nodo per metterlo al centro. La scheda **Passaggi** riporta i testi originali. Se arrivi da un altro nodo, la scheda evidenzia i passaggi in comune. Chiudi il filtro con la × per leggere anche gli altri. Il numero o la data aprono il capitolo nel diario.
- Una linea continua indica un partecipante o un riferimento inserito nel diario. Una linea tratteggiata indica una menzione nello stesso passaggio. Per esempio, un incontro tra due personaggi può comparire come passaggio comune senza stabilire se siano amici o nemici.
- Le frecce in basso sulla mappa mostrano altri collegamenti. **Legami** li elenca anche in forma testuale. I pulsanti + e − cambiano l’ingrandimento. Quando ingrandisci puoi trascinare lo sfondo per spostarti.
- **Indice** raccoglie tutti i nodi del periodo per categoria. La ricerca trova anche frasi dei resoconti che non hanno generato un nodo.
- Con **Fino a** o il cursore ricostruisci la mappa usando solo le sessioni giocate fino alla data selezionata. Il filtro usa il testo pubblicato oggi per ciascuna sessione, comprese le correzioni successive.

## Aggiornamenti

Modifica il resoconto in **Sessioni** e pubblicalo per tutti o per i giocatori. Per indicare con precisione una persona, un luogo, una missione o un oggetto, aggiungi il riferimento nell’editor. Per i vecchi testi, la mappa suggerisce nomi propri dai paragrafi. Le grafie diverse possono creare voci distinte. I nomi ambigui non uniscono schede diverse. Se usi [Khuzoe Chronicle](chronicle-wiki.md), la mappa include le cronache approvate accessibili all’account e distingue ipotesi, testimonianze, risposte, decisioni e scadenze.

La pagina legge di nuovo il diario all’apertura, quando torna visibile e ogni minuto mentre rimane visibile. Il pulsante di aggiornamento consente una lettura immediata. Nuove pubblicazioni, correzioni e ritiri si riflettono alla lettura successiva. Se il servizio online è irraggiungibile, la pagina segnala l’uso dell’archivio statico della campagna, che può essere meno recente.

## Visibilità e verifica

La mappa usa la vista giocatore di CriptaSessions, anche per chi può modificare il diario. Esclude bozze, sessioni archiviate, contenuti del DM ed eventi privati prima di estrarre i nomi. Legge il vecchio riassunto HTML solo nei capitoli storici privi del campo degli eventi. Non interroga i dossier, le note personali o le trascrizioni locali. Una frase pubblicata resta visibile a chi ha accesso al resoconto, quindi conserva gli spoiler negli spazi riservati al DM.

Il grafo viene costruito in memoria nel browser. Per la sola mappa bastano i file statici della wiki e il servizio di Sessioni già in uso. Non occorrono un nuovo database, una chiave per un modello di IA o un processo per rigenerare un indice. Le cronache automatiche dipendono dalla configurazione di Chronicle.

Dalla radice del progetto, esegui le prove offline con `npm.cmd run test:session-map`. Per verificare anche la pubblicazione e l’annullamento delle cronache, usa `npm.cmd run test:chronicle`.
