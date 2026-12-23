# Automazioni nella wiki

Apri [Automazioni → Editor](../pages/automazioni.html#editor) dal menu della wiki, sia sul sito sia in locale. Il catalogo e il simulatore si caricano al primo utilizzo. Le bozze salvate su localhost restano separate da quelle del sito. Per spostarle usa Esporta e Importa.

## Prima prova

1. In **Gioco**, scegli **Apri → Esempi → Pugno**. Leggi dall’alto in basso quando si attiva la capacità e cosa succede se un attacco va a segno.
2. Scegli il passaggio dei dadi e cambia il numero di dadi per un critico. Premi **Prova** e scegli **Critico**. Confronta il tiro con quello di un colpo normale.
3. Usa **Nuova** per partire da zero. Scegli il nome e quando si attiva la capacità. L’editor prepara automaticamente il codice identificativo.
4. Aggiungi i passaggi con **+** o trascinali nel punto desiderato. Prova a inserire **Tira i dadi** e poi **Infliggi danni**. Il secondo può usare il totale del primo. Le condizioni permettono di scegliere quando eseguire un passaggio.
5. Se ci sono problemi, premi l’avviso sopra la sequenza per trovare il punto da correggere. In **Avanzate** puoi intervenire sui riferimenti e sulle formule della stessa bozza.

Il [catalogo](../pages/automazioni.html#catalogo) permette di cercare un’azione, leggerne la descrizione e aggiungerla all’editor. Le firme e gli identificativi sono in **Dettagli tecnici**.

## Creare e modificare con Astra

Accedi con un account che può modificare la campagna. Premi **Astra** nella barra dell’editor.

1. In **Crea da zero** descrivi evento, destinatario, condizioni ed effetto. Puoi partire da «All’uso tira 2d8 + 3 e cura il bersaglio di altrettanti PF. Se il tiro è annullato, fermati».
2. Per modificare una capacità esistente, seleziona il passaggio che vuoi cambiare. In **Modifica questa automazione** verifica la selezione, poi scrivi ad esempio «Cambia il dado di cura da d6 a d10 lasciando invariato il bonus».
3. Premi **Genera proposta** oppure Ctrl+Invio. Se Astra chiede un dettaglio, rispondi nella stessa finestra. Controlla il riepilogo, le differenze e gli eventuali dati di prova. Usa **Rivedi** per una precisazione o **Scarta** per ricominciare.
4. **Prova** manda la proposta al simulatore senza salvarla. Torna all’editor e riapri **Astra** per riprenderla. **Crea bozza** conserva la nuova automazione. **Applica modifiche** aggiorna il programma selezionato con un solo passaggio annullabile e preserva i dati di prova esistenti. Le nuove regole collegate compaiono nell’anteprima. Una proposta in attesa rimane in memoria finché la pagina e il documento restano aperti.

La wiki usa il Worker configurato dal sito. La generazione richiede la rotta `POST /api/ai/automations`, la chiave OpenAI del Worker e i permessi di modifica della campagna. Il modello predefinito è `gpt-6.2-astra`. Il generatore **Automazioni → Crea e modifica con Astra** è configurabile nelle impostazioni AI. La generazione invia al servizio AI la richiesta, le precisazioni, l’eventuale proposta precedente, esempi selezionati dal catalogo e, in modifica, il solo programma attivo con l’indice del blocco. Evita dati riservati nelle istruzioni o nei programmi.

La prima richiesta include le firme più pertinenti e un indice delle altre operazioni. Se Astra risponde `unsupported`, il Worker ripete la valutazione con tutte le 436 operazioni, le 902 firme, le istruzioni e gli operatori. Solo questa seconda valutazione può mostrare un limite nell’editor. Richiede più tempo e token. Se fallisce, l’editor segnala un errore tecnico e conserva la richiesta.

Il Worker verifica le firme e può chiedere una sola correzione automatica se la proposta completa risulta incompatibile. In totale sono possibili al massimo tre chiamate per invio, con un limite di tempo condiviso. Aggiorna insieme editor e Worker per il protocollo `khuzoe.astra/2`. L’editor verifica anche i collegamenti con la bozza effettiva. I controlli tecnici non garantiscono la correttezza delle regole di gioco. Prova anche rinunce, tiri falliti, assenza di risorse e destinatari non validi. Il test locale `node scripts/test-astra-automations.mjs` usa il Worker in Miniflare con un servizio AI simulato.

L’esempio **Pugno · Benedizione al secondo colpo** usa `counter.streak` e dati di prova modificabili. Considera i danni contundenti e applica Bless al solo attaccante con concentrazione fino a un minuto.

## Richiedere un’automazione dalla scheda NPC

1. Come DM, apri la scheda sincronizzata fuori dalla modalità di modifica e premi **Richiedi automazione**. Controlla le corrispondenze del catalogo. Puoi usare una regola esistente o chiedere una variante.
2. Seleziona fino a 40 capacità, scrivi le eventuali indicazioni per ciascuna e premi **Richiedi selezionate**. Ricontrolla l’elenco, aggiungi le indicazioni comuni e premi **Invia richiesta**. Ogni capacità ha un proprio stato. L’invio non usa Astra e lascia la scheda invariata.
3. Controlla **Automazioni → Richieste** nella campagna interessata o usa **Aggiorna** sulla scheda. Se lo stato è **Chiarimenti richiesti**, premi **Rispondi**. Se la capacità è cambiata, verifica il testo e aggiorna la richiesta. Puoi annullare una richiesta aperta anche dopo aver rimosso la capacità.
4. Per una proposta **Da approvare** controlla i passaggi. I programmi a blocchi si possono provare sulla mappa. Per le regole del compositore classico sono disponibili il riepilogo e i controlli dei riferimenti, la prova in gioco richiede Foundry. **Chiedi revisione** riapre il lavoro e richiede una nuova approvazione.
5. Con **Approva e salva bozza** registri l’approvazione e salvi una copia nel browser. La proposta ricevuta resta nella scheda della wiki. Le tue modifiche alla bozza restano locali. Per inviare il collegamento al mondo scegli esplicitamente **Approva e collega a Foundry** o **Collega a Foundry**.

### Elaborazione riservata all’amministratore

La coda usa `/api/automation-requests`. Ciascun DM vede le proprie richieste e l’amministratore globale può consultare quelle della campagna. Il Worker rilegge la scheda corrente e verifica l’impronta delle meccaniche e degli attacchi prima della consegna. D1 conserva gli identificativi, i nomi, lo stato, le indicazioni e la proposta. Evita dati personali nelle indicazioni.

Sul computer con la skill personale installata, usa **$khuzoe-automazioni elenca le richieste** per consultare le campagne configurate. **$khuzoe-automazioni elabora le richieste in attesa** prepara e verifica le proposte da restituire ai DM. Occorre la sessione amministrativa di Chronicle. La skill locale usa la disponibilità di Codex.

Per un eventuale avviso, il comando `novita` legge soltanto gli ID in attesa e le versioni delle richieste dei DM. Conserva come chiave di notifica la combinazione di campagna, ID e versione. Un rilascio tecnico non genera una nuova versione di notifica. Per lavorare usa invece la versione corrente restituita da `elenca`. La wiki non attiva monitoraggi o elaborazioni automatiche.

Prima del rilascio verifica le migrazioni pendenti su D1 `khuzoe-wiki` e applica [0010_automation_requests.sql](../workers/main-worker/migrations/0010_automation_requests.sql). Pubblica prima il Worker e poi il sito. Il test locale `node --test scripts/khuzoe-editor/npc-requests.test.mjs` usa un database isolato e blocca le chiamate esterne.

## Importare un NPC nell’editor

1. **Automazioni → Automatizza NPC → Importa JSON** permette di esaminare il file di un singolo NPC nel browser. L’invio di una richiesta ad Astra dall’editor usa il budget AI.
2. Controlla l’elenco. Il confronto con il catalogo è locale. Le regole già configurate sulla scheda e le corrispondenze complete sono escluse dalla generazione di gruppo. Le alternative del 2014, le singole fasi e gli abbinamenti incerti restano da confrontare. Verifica le varianti personalizzate anche quando il nome coincide. Per i nomi senza descrizione aggiungi la meccanica mancante.
3. Rivedi le caselle selezionate, anche quelle nascoste dai filtri. **Genera selezionate** mostra l’anteprima. Solo **Invia ad Astra** contatta il Worker configurato dalla wiki. Serve l’accesso e ogni capacità usa il budget API. Astra riceve i dati meccanici indicati, il contesto delle altre capacità che rientra nello spazio disponibile, esempi del catalogo e l’eventuale proposta precedente. Controlla i testi prima dell’invio. **Interrompi** ferma la coda e conserva le proposte già ricevute. La richiesta già partita potrebbe essere addebitata.
4. Verifica le interazioni segnalate tra capacità, ad esempio due reazioni che usano la stessa risorsa. Sono controlli statici. La prova automatica simula una capacità alla volta con dati di esempio. Per cambiare esiti e posizioni usa **Prova** e poi **Usa questa prova**. Per una capacità incompleta rispondi ad Astra oppure scegli **Gestisci al tavolo**.
5. Salva le bozze nel browser. Le proposte importate e non approvate si perdono ricaricando la pagina o sostituendo la scheda. Per collegare una capacità apri la scheda gestita dalla wiki.

## Collegamento a Foundry

Servono una scheda NPC gestita, accesso DM con modifica delle statistiche, il Worker aggiornato e un mondo con Khuzoe Automations 0.56.3 e Khuzoe Wiki Sync 0.11.51 o versioni compatibili, in modalità nativa senza Midi-QOL. Ricarica il client GM dopo l’aggiornamento dei moduli e sincronizza nuovamente la scheda. Nella wiki locale il comando usa il Worker configurato per la campagna. Se è quello di produzione, il comando confermato arriva al mondo reale.

- Il pannello mostra il mondo e l’attività di destinazione. Se più attività sono compatibili, scegline una. A inizio o fine turno il programma si lega direttamente alla capacità. Un file JSON importato consente solo la revisione e le prove locali.
- **In coda** significa che il Worker ha ricevuto la richiesta. Il client GM la preleva, verifica gli identificativi e salva il programma sulla capacità. **Collegata a Foundry** appare quando la scheda risincronizzata contiene lo stesso programma. Se un invio fallisce, la bozza resta nel browser. Controlla il messaggio della sincronizzazione prima di riprovare.
- Vengono inviati solo l’ingresso e le regole del programma con i rispettivi identificativi e versioni. Il mondo fornisce i bersagli, i valori della scheda e i tiri. Le risposte di prova, i prompt e le posizioni della mappa restano esclusi dal comando.
- Sono disponibili usi di attività, esiti di attacchi, salvezze, danni inflitti, cure, inizi e fini turno. I programmi possono includere formule, condizioni, serie di colpi, distanze, danni, PF, effetti, scelte e gruppi di bersagli. Il tiro per colpire è quello dell’attività originale. Il contatore dei colpi consecutivi vive sul client che risolve gli attacchi nel turno e si azzera se lo ricarichi.
- Il pannello conserva le automazioni preesistenti e blocca le sovrapposizioni riconosciute, ad esempio un secondo tiro dei danni sulla stessa attività. I programmi parziali, le reazioni prima del tiro e gli eventi o le varianti privi di adattatore rimangono bozze. Un programma collegato non viene sovrascritto da un’approvazione successiva.

Il contratto del programma è SDK 0.56.2, formato 1. Mantieni allineati `assets/js/shared/khuzoe-blocks/binding.mjs` e `khuzoe-automations/scripts/blocks/binding.mjs` cambiando solo il percorso di importazione del motore. I controlli mirati sono `node --test scripts/khuzoe-editor/npc-connection.test.mjs scripts/test-npc-link-worker.mjs` nella wiki, `node tools/test-wiki-program.mjs` nel modulo di automazione e `node --test tools/test-npc-program-link.mjs` in Wiki Sync.

## Conservazione e limiti

Le bozze rimangono nel browser, divise per origine, versione del catalogo e campagna. Le modifiche vengono salvate automaticamente. Il pulsante **Salva** permette anche di conservare una copia appena aperta. La cronologia annulla/ripristina dura fino al cambio di documento o al ricaricamento. Il menu **…** permette di duplicare, importare ed esportare. Conserva una copia JSON prima di cancellare i dati del browser o cambiare versione.

L’importazione verifica la versione e la struttura dei dati. Un manifesto autonomo del formato SDK 1 usa la prima regola come ingresso. In una bozza sono ammessi fino a 192 programmi, incluse le dipendenze. I programmi della libreria, le schede e i mondi di Foundry restano invariati. Il simulatore esegue il motore con risposte locali, senza riprodurre le interazioni reali dei client.

La wiki legge le tre risorse statiche versionate in `assets/khuzoe-blocks/<versione>/`. Per aggiornarle esegui `node scripts/khuzoe-catalog/review.mjs --web` e `node scripts/khuzoe-simulator/build.mjs --web` con l’SDK verificato. Il catalogo delle regole è pubblico. Le bozze e le schede importate restano separate dall’archivio.

Per rigenerare gli strumenti autonomi segui le istruzioni del [simulatore](khuzoe-simulatore.md). Esegui i test dell’editor con `node --test scripts/khuzoe-editor/*.test.mjs`.
