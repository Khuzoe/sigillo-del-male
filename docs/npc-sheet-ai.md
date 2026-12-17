# Modifica NPC con AI

Il pulsante nella barra della scheda apre una revisione dell’intero NPC di gioco: statistiche, capacità, incantesimi, inventario ed effetti. È disponibile ai DM e all’admin per Cripta di Sangue, Mago Folle e Oltre il Velo. Avatar e dossier della wiki conservano i propri strumenti.

Una richiesta può combinare aggiornamenti, aggiunte e rimozioni. L’AI restituisce operazioni mirate sui documenti nativi, non un Actor sostitutivo. Il riepilogo distingue ogni modifica, creazione e rimozione; l’editor manuale è lo stesso usato dal resto della scheda. La conferma rimane esplicita.

## Campi guidati

Se una risposta di **Modifica la scheda** descrive più volte lo stesso campo, il sito unisce le indicazioni compatibili. Se propone due valori diversi, **Correggi proposta senza AI** mostra la capacità, il campo e le alternative. Seleziona un valore e premi **Prepara bozza senza AI**. Le altre modifiche restano nella proposta. Una risposta già conservata viene ricontrollata quando riapri **Modifica scheda NPC**, senza usare di nuovo il modello. La scheda in Foundry cambia dopo **Applica alla scheda**.

Se due attività sono candidate per lo stesso uso leggendario, la finestra mostra il nome e il tipo di ciascuna quando disponibili. Per il **Laccio ematico** di Karla scegli l’attacco da **1 punto**. Il trascinamento è un possibile seguito del colpo. Puoi preparare e salvare la bozza anche se la scheda è stata archiviata con una versione precedente di Wiki Sync. Quando un GM apre il mondo con Wiki Sync **0.11.37** o successivo e il PNG si sincronizza, **Applica alla scheda** diventa disponibile nella stessa finestra.

Per una modifica meccanica il modello riceve la scheda effettiva dell’NPC, gli scheletri degli otto tipi di oggetto e i cinque tipi di attività che l’editor può creare. Lo schema della risposta specifica i valori ammessi per bonus di caratteristica, distanze delle armi, preparazione degli incantesimi, tipo e gittata delle attività, dadi di danno e tiri salvezza a CD fissa. Lo stesso catalogo traduce i campi compilati in modifiche native. Per esempio, un bonus di `+2` al tiro salvezza di Costituzione produce una scrittura su `system.abilities.con.bonuses.save`.

Alla creazione di un tratto come Serraggio, l’AI può indicare Destrezza, CD 19 e 4d8 contundenti. Il sito scrive il tiro salvezza e i dadi sull’attività selezionata. Per una nuova arma può collocare i dadi nel danno base. Le meccaniche articolate e i campi privi di un modulo guidato conservano il formato nativo e i relativi controlli. Per una proposta precedente respinta su un bonus di caratteristica, il Worker recupera il valore di partenza dallo snapshot disponibile e sottopone la bozza a revisione. Alla conferma controlla se il campo è cambiato nel frattempo.

Nella finestra di revisione, il confronto usa la copia iniziale inviata dal server per quella proposta. Il browser salva una copia di recupero dopo una modifica manuale. **Salva bozza** conserva la revisione sul sito. Alla conferma il Worker verifica la sorgente archiviata e i valori correnti dei campi interessati prima di inviare il gruppo a Foundry.

## Riferimento visivo

**Modifica NPC con AI** usa `gpt-6.2-sol` con ragionamento `medium` per le modifiche, le revisioni e le traduzioni dell’intera scheda. La richiesta include i dati nativi filtrati, le istruzioni del GM e l’eventuale bozza da rivedere. Quando è disponibile, il Worker allega l’avatar salvato sulla wiki come `input_image` con dettaglio `low`. [Documentazione OpenAI sugli input visivi](https://developers.openai.com/api/docs/guides/images-vision).

L’avatar serve a mantenere coerenti anatomia, abbigliamento, equipaggiamento e dettagli delle modifiche richieste. Le istruzioni del GM e le regole esistenti hanno precedenza. L’aspetto non dimostra automaticamente allineamento, immunità, volo o poteri; le inferenze vanno dichiarate nelle ipotesi. La traduzione conserva le meccaniche anche in presenza dell’immagine. Il contesto della scheda comprende anche l’eventuale biografia nei dati nativi di Foundry; i dossier separati della wiki restano esclusi.

L’immagine viene letta esclusivamente da R2 nella campagna corrente, con limite di 12 MB. Chiave ed ETag vengono fissati all’avvio; l’immagine viene letta e ricontrollata prima della chiamata al modello. Un riferimento mancante, cambiato o troppo grande ferma il lavoro prima della chiamata AI, senza tentativi automatici. I byte dell’immagine rimangono temporanei: non sono archiviati nelle bozze, mostrati nelle risposte pubbliche o riscritti sui media esistenti. Ogni revisione con AI usa l’avatar attualmente salvato. Salvataggio, riapertura gratuita e conferma non richiedono un’altra analisi visiva.

Senza un avatar disponibile la richiesta continua con dati e testi. La finestra indica se la richiesta include il riferimento visivo e distingue le vecchie proposte generate senza immagine. La capacità `nativeSheetVisualInput: 1` impedisce di inviare nuovi lavori a un coordinatore precedente che ignorerebbe l’avatar. Occorre pubblicare Worker e frontend aggiornati; questa modifica non richiede aggiornamenti a Foundry né riscritture dei JSON NPC.

## Automatizza una scheda esistente

Dalla barra di un NPC scegli **Strumenti AI → Automatizza scheda**. Puoi lasciare vuote le indicazioni e premere **Analizza scheda**, oppure specificare un’eccezione come «Lascia invariata Parata». L’analisi usa il budget AI e la scheda sincronizzata, senza inviare il ritratto.

L’assistente esamina tratti, azioni, incantesimi, armi, equipaggiamento, consumabili e strumenti. Propone i tiri, i danni, gli effetti e i blocchi Khuzoe mancanti, nei limiti del supporto del mondo. Le stime vanno controllate prima dell’invio. Le regole narrative e le decisioni manuali rimangono nel testo. Il DM decide la sequenza del multiattacco.

- Apri una voce per leggere cosa farà in Foundry. Le proposte sono inizialmente selezionate. Puoi deselezionarle singolarmente o tutte insieme.
- **Salva bozza** mantiene l’intera proposta. Le spunte restano nella scheda del browser per quella proposta. Una nuova generazione va controllata di nuovo.
- **Applica selezione** invia solo le voci spuntate. Una revisione senza aggiunte rimane consultabile e non genera alcun comando.
- Le statistiche, i testi, le quantità, gli utilizzi spesi e le meccaniche già configurate sono protetti anche alla conferma. Una proposta incompatibile viene esclusa e segnalata. Per sostituire valori esistenti usa **Modifica abilità**. Per creare nuove capacità da un testo usa **Modifica scheda NPC → Converti un testo in abilità giocabili**.

## Dallo statblock alle capacità giocabili

In **Modifica scheda NPC**, scegli **Converti un testo in abilità giocabili**. Incolla lo statblock oppure lascia il campo vuoto per usare i testi già sincronizzati. Il modello predefinito per le schede è `gpt-6.2-sol`. Questa modalità usa il testo e le meccaniche dell’NPC. Per ogni capacità il modello indica le clausole da risolvere al tavolo.

Il Morso di un vampiro può mantenere sullo stesso attacco un bonus finale di +9 e due parti di danno, per esempio 1d6+4 perforanti e 3d6 necrotici. Con Wiki Sync 0.11.37, se il testo prevede anche un uso leggendario da 2, la proposta può collegarlo alla stessa attività. **Applica alla scheda** accoda il salvataggio dei valori mostrati in anteprima.

## Traduzione

Il comando rapido **Traduci tutte le capacità** sceglie la modalità `translate`. Questa modalità ammette soltanto nomi e testi: vieta modifiche meccaniche, aggiunte e rimozioni e controlla numeri, espressioni dei dadi e riferimenti Foundry. L’editor mostra solo i campi testuali. Gli effetti generati dai preset restano gestiti dai preset. Lo schema inviato per questa modalità offre soltanto aggiornamenti di campi testuali esistenti.

## Anteprima e automazioni

Creazione, modifica singola e scheda completa condividono la verifica dei danni. Il Worker usa la classificazione dell’AI e controlli locali su attività, arma base e tiri collegati. Le stime valgono solo per la generazione. Il salvataggio manuale conserva le correzioni del DM. La traduzione ha uno schema separato.

Wiki Sync 0.11.47 comunica il catalogo effettivo nel campo `versions.npcAutomationCatalog` dello snapshot, soltanto con motore nativo e catalogo compatibile. Le modifiche AI a una capacità gestiscono i blocchi tramite `blocks` con modalità `keep`, `append`, `replace` o `remove`. Il compilatore risolve gli identificativi delle attività e valida le regole sia nella proposta sia prima dell’applicazione. Le trasformazioni in due stadi richiedono il catalogo 4 di Khuzoe Automations. I mondi precedenti conservano le funzioni già disponibili secondo il profilo sincronizzato.

Le prove `node scripts/test-npc-playability.mjs`, `node scripts/test-npc-ai-editor-worker.mjs --incomplete`, `node scripts/test-npc-ai-ability-edit-worker.mjs --blocks` e `node scripts/test-npc-sheet-ai-worker.mjs --blocks` usano dati simulati.

## Contratto e sincronizzazione

- Formato `npc-native-sheet-edit-v1`, coordinatore privato con scope `:sheet`.
- Il contesto comprende la scheda meccanica e le versioni installate, con proiezione priva di macro, dati di proprietà, flag privati e probabilità riservate. Nessun codice generato viene eseguito.
- Nuovi Item e ActiveEffect ricevono ID stabili. Per attività ed effetti delle capacità viene usato lo stesso compilatore degli aggiornamenti AI delle singole abilità.
- Prima della conferma, i campi coinvolti vengono confrontati con lo snapshot corrente. PF, utilizzi consumati e campi estranei alla richiesta non vengono ripristinati.
- Un solo comando D1 `nativeSheetVersion: 1` contiene il gruppo. I lettori del sito ricevono il riepilogo, senza i documenti grezzi o i dati nascosti contenuti nelle basi di confronto.
- Wiki Sync **0.11.19** pubblicizza `nativeSheetEditor: 1` nelle tre campagne, verifica tutti i documenti con i modelli installati prima di scrivere e registra la ricevuta del gruppo. Le ripetizioni non applicano nuovamente il comando.
- Foundry non offre una transazione tra documenti: un errore durante l’applicazione attiva il ripristino delle modifiche del gruppo. Un conflitto durante il ripristino viene segnalato senza sovrascrivere le modifiche concorrenti. Non è una garanzia di atomicità contro arresti del processo o modifiche di altri moduli durante l’applicazione.
- Una proposta bloccata prima dell’accodamento torna modificabile; una conferma già accodata viene recuperata tramite il suo identificativo, senza duplicati.

Il supporto delle altre campagne usa la stessa struttura D1 del pilota, senza nuove tabelle. I documenti gestiti vengono copiati e verificati prima dell’attivazione: gli originali KV restano intatti. I vecchi canali AI e le loro bozze conservano i propri contratti.

## Disponibilità e caricamento automatico

`canGenerate` richiede un JSON nativo completo già archiviato, indipendentemente dalla versione di Wiki Sync che lo aveva inviato. La proposta e la bozza possono essere preparate con Foundry spento. `canSync` verifica separatamente che sia stata comunicata la capacità di applicare il gruppo: soltanto la conferma attende questo requisito. Non viene prenotata un’altra chiamata AI quando Foundry aggiorna la capacità.

All’apertura del mondo, il modulo controlla tutti gli NPC già noti allo stato locale o all’indice della wiki. Questa coda è separata da immagini e normali aggiornamenti: un caricamento media fallito non blocca il JSON. Il controllo rileva anche modifiche eseguite mentre il modulo era disattivato. Gli hash invariati non generano nuovi invii. I lavori procedono uno alla volta con attesa progressiva sugli errori, sotto il controllo del GM principale; i passaggi di GM riprendono la raccolta.

La finestra del sito attende automaticamente i dati mancanti e abilita i comandi quando arrivano. In assenza di dati controlla più raramente dopo il primo minuto. Non richiede selezione, condivisione o sincronizzazione manuale degli NPC. Serve una prima connessione al mondo con il modulo aggiornato se il sito non ha mai ricevuto il JSON; un Actor assente dal mondo non può essere inventato dal solo dossier.

## Costi, archiviazione e limiti

Una generazione registra un tentativo, senza limiti mensili locali. Nessuna generazione immagini e nessun tentativo automatico a pagamento. Modello e impostazioni restano quelli del generatore di abilità; per una revisione ampia il limite di risposta è 32.000 token. Il costo effettivo dipende dalla lunghezza di input e output.

Le bozze vengono conservate in parti private e transazionali del Durable Object, rispettando il limite per singolo valore. Il contesto ha un massimo di 240 kB, la bozza 1,5 MB, il piano di sincronizzazione 700 kB e il lavoro archiviato 2 MiB: gli eccessi vengono rifiutati, senza troncamento. I candidati non validi vengono conservati privatamente per una futura correzione del compilatore.

Le regole prive di automazione possono essere importate come capacità descrittive da gestire manualmente dal GM. Il testo completo rimane nella descrizione della rispettiva capacità; `unsupported` e gli avvisi ricavati dai collegamenti automatici non impediscono la conferma della scheda completa. Resistenza alla Magia può quindi conservare la regola del vantaggio senza effetti automatici, e Resistenza Leggendaria il testo e il contatore degli utilizzi senza decidere l’esito del TS. Non si inventano attività, flag o automazioni fittizie. Strutture non valide, nuovi duplicati, modifiche protette e conflitti continuano a bloccare l’invio. Anomalie preesistenti vengono conservate durante modifiche indipendenti; i dati ambigui restano in sola lettura. Rimangono protetti identità, permessi, origine dei documenti, macro e configurazioni dei dadi riservate. Le modifiche al runtime dei token non collegati rimangono gestite sui token. I dettagli su campi nullable, velocità, effetti v14 e identificatori Midi sono in [Campi e automazioni dopo l’audit](npc-ai-editor.md#campi-e-automazioni-dopo-laudit-dei-json).

## Verifica

`npm run test:npc-sheet-ai` controlla compilazione e protezioni della traduzione, interfaccia con l’editor condiviso, archiviazione a parti, vere route Worker con D1 di prova e applicazione del gruppo tramite l’adattatore Wiki Sync installato. Comprende conflitti, ricevute, ripetizioni e ripristino; invio di testo e avatar, revisioni con il nuovo avatar, dettaglio visivo, assenza dell’immagine, isolamento campagne, blocco per riferimento cambiato/mancante/troppo grande e nessuna persistenza del base64. Le chiamate al servizio AI sono simulate e non vengono modificati Actor reali.
