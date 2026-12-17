# Migliora con Astra

In un generatore immagini premi **Migliora con Astra** vicino alle indicazioni visive. Puoi partire da appunti brevi, oppure usare il contesto disponibile, ad esempio un personaggio o un capitolo. Ogni richiesta, compreso **Rielabora**, usa una chiamata al modello configurato per i prompt.

Modifica la proposta, copiala o annulla per conservare il campo originale. **Usa prompt** riporta il testo nel campo, dove puoi modificarlo ancora prima di avviare la generazione. Le specifiche tecniche e lo stile del generatore rimangono attivi. Se il modello restituisce troppo testo puoi accorciarlo senza chiedere una nuova versione.

## Ritratti e pose

Per un personaggio già presente sulla wiki, Astra usa l’avatar salvato per riconoscere lineamenti, proporzioni e colori. Legge il ruolo, la citazione, i dati fisici e brevi estratti di un massimo di quattro capitoli accessibili e pubblici. Dà precedenza ad aspetto, carattere e particolarità. Esclude i capitoli riservati e non prende oggetti dall’inventario. Se un accessorio deve comparire, puoi nominarlo nelle indicazioni.

La proposta traduce il carattere in un gesto e suggerisce inquadratura, prospettiva, stile, luce e palette adatti al formato. Per un nuovo NPC parte dalla descrizione e dalle indicazioni disponibili. Il testo resta modificabile prima della generazione.

Per avatar, token e pose di un personaggio esistente, il testo recuperato automaticamente dall’ultima generazione resta consultabile in **Testo precedente**. Astra parte dalle informazioni e dall’avatar disponibili. Per riusare quel testo seleziona **Riprendi testo**, modificalo e premi **Rielabora**. Se lasci invariata una proposta, **Rielabora** chiede una variante basata sulle tue ultime indicazioni.

### Coerenza della posa

Astra verifica la posa nella stessa richiesta in cui prepara il testo. Per una figura intera sceglie un gesto principale, distingue i lati del personaggio da quelli dell’immagine e controlla quali parti del corpo risultano visibili. Tiene conto degli appoggi, delle articolazioni, delle prese e dei volumi sotto i tessuti. Per i primi piani si concentra sulla parte visibile. Nelle scene tiene distinti i gesti dei singoli soggetti.

Anche se scrivi il prompt a mano, il generatore riceve indicazioni anatomiche adatte all’inquadratura. In **Impostazioni AI** il segnaposto `{{anatomy}}` ne determina la posizione. Se un modello personalizzato lo omette, il servizio aggiunge le indicazioni in apertura. Controlla comunque l’anteprima prima di confermare. Queste istruzioni guidano la generazione e lasciano a te la verifica dell’immagine.

## Dove si trova

- Il nuovo NPC ha due campi per avatar e token. La breve descrizione rimane separata e può essere salvata nel dossier.
- Avatar e token esistenti, card Foundry e pose hanno indicazioni indipendenti.
- Ogni icona di capacità ha il suo campo. Nella creazione di una capacità attiva la casella dell’icona oppure apri la proposta.
- Nodi, alberi, oggetti ed effetti usano i rispettivi campi visivi. Nella revisione di un albero seleziona le icone per proporre uno stile comune. Il bottino usa una direzione condivisa dagli oggetti della serie.
- Nel dossier scegli un’illustrazione, la carta o il profilo inciso.
- Il sorgente di Khuzoe Tiles Creator in `integrations` usa il campo di modifica della mappa. Puoi rivedere la proposta o ripristinare il testo precedente. Questo comando invia solo testo. Il modulo installato in Foundry va aggiornato separatamente.

## Servizio della wiki

Anche la wiki aperta su Live Server usa il Worker pubblicato. Le modifiche locali alle istruzioni del Worker sono verificabili con i test simulati qui sotto. Per vederle dalla wiki serve un Worker aggiornato.

Il Worker espone `POST /api/ai/image-prompt` con autenticazione dell’account e permessi della campagna o della scheda. Usa il segreto OpenAI già configurato nel Worker. Il modello predefinito è `gpt-6.2-astra`, modificabile in **Impostazioni AI → Immagini → Migliora con Astra**. Pubblicare il Worker prima delle pagine.

Il servizio invia il testo e il contesto selezionato al modello. Se previsto, legge l’avatar della scheda dall’archivio della campagna. Le note delimitate da `%%` vengono escluse. Gli allegati locali del generatore rimangono destinati alla generazione dell’immagine. Le proposte scartate restano fuori dalle schede. Le richieste di miglioramento non scrivono documenti, non creano lavori immagine e non si ripetono automaticamente.

## Verifiche

`npm run test:image-prompt` verifica il Worker con un provider simulato. `node scripts/test-image-prompt-ui.mjs` usa Puppeteer e una pagina isolata con risposte simulate.
