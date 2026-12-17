# Migliora con Astra

In un generatore immagini premi **Migliora con Astra** vicino alle indicazioni visive. Puoi partire da appunti brevi, oppure usare il contesto disponibile, ad esempio un personaggio o un capitolo. Ogni richiesta, compreso **Rielabora**, usa una chiamata al modello configurato per i prompt.

Modifica la proposta, copiala o annulla per conservare il campo originale. **Usa prompt** riporta il testo nel campo, dove puoi modificarlo ancora prima di avviare la generazione. Le specifiche tecniche e lo stile del generatore rimangono attivi. Se il modello restituisce troppo testo puoi accorciarlo senza chiedere una nuova versione.

## Dove si trova

- Il nuovo NPC ha due campi per avatar e token. La breve descrizione rimane separata e può essere salvata nel dossier.
- Avatar e token esistenti, card Foundry e pose hanno indicazioni indipendenti.
- Ogni icona di capacità ha il suo campo. Nella creazione di una capacità attiva la casella dell’icona oppure apri la proposta.
- Nodi, alberi, oggetti ed effetti usano i rispettivi campi visivi. Nella revisione di un albero seleziona le icone per proporre uno stile comune. Il bottino usa una direzione condivisa dagli oggetti della serie.
- Nel dossier scegli un’illustrazione, la carta o il profilo inciso.
- Il sorgente di Khuzoe Tiles Creator in `integrations` usa il campo di modifica della mappa. Puoi rivedere la proposta o ripristinare il testo precedente. Questo comando invia solo testo. Il modulo installato in Foundry va aggiornato separatamente.

## Servizio della wiki

Il Worker espone `POST /api/ai/image-prompt` con autenticazione dell’account e permessi della campagna o della scheda. Usa il segreto OpenAI già configurato nel Worker. Il modello predefinito è `gpt-6.2-astra`, modificabile in **Impostazioni AI → Immagini → Migliora con Astra**. Pubblicare il Worker prima delle pagine.

Il servizio invia il testo e il contesto selezionato al modello. Se previsto, legge l’avatar della scheda dall’archivio della campagna. Le note delimitate da `%%` vengono escluse. Gli allegati locali del generatore rimangono destinati alla generazione dell’immagine. Le proposte scartate restano fuori dalle schede. Le richieste di miglioramento non scrivono documenti, non creano lavori immagine e non si ripetono automaticamente.

## Verifiche

`npm run test:image-prompt` verifica il Worker con un provider simulato. `node scripts/test-image-prompt-ui.mjs` usa Puppeteer e una pagina isolata con risposte simulate.
