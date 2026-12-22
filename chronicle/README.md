# Khuzoe Chronicle

Apri **Khuzoe Chronicle.exe** in questa cartella. L’app Windows esegue il registratore, il server locale e la coda di elaborazione. La finestra si può chiudere. Dal menu dell’icona di Zoe accanto all’orologio puoi riaprire il tavolo, arrestare Chronicle o abilitare l’avvio con Windows.

## Primo avvio

1. Scegli la campagna in alto a sinistra. Su questo PC trovi **Oltre il Velo → Sessioni → Il voto dei paladini**. È una bozza del 18 dicembre preparata dal PDF originale. La puoi leggere senza rete o abbonamento. Una nuova installazione parte con l’archivio vuoto.
2. In **Impostazioni → Verifica installazione** controlla FFmpeg, Whisper, il modello per la trascrizione e la ricerca semantica. Il riconoscimento automatico delle voci in un file misto è facoltativo. La diagnostica di ChatGPT controlla solo la modalità di accesso del programma Codex.
3. Per registrare, [crea il bot sul portale Discord](https://discord.com/developers/applications), invitalo nel server e segui la [guida ai permessi](discord/README.md). In **Impostazioni** inserisci token del bot, ID del server, canale vocale, canale di testo, ID degli operatori e partecipanti consenzienti. Associa ogni ID al nome del PG o al ruolo di narratore. Salva e torna al tavolo.
4. Scegli **Collega Discord**. Il bot registra il comando `/sessione`. Con il gruppo consenziente, fai una prova breve prima di una partita lunga. Controlla che appaia una traccia per ogni persona che parla e riascolta le voci dopo lo stop. Per cambiare elenco o canali disconnetti il bot, salva i cambiamenti e ricollegalo.
5. Per pubblicare, attiva prima il [servizio della wiki](../docs/chronicle-wiki.md). Accedi con il codice dispositivo di un account autorizzato in **Impostazioni → Wiki**. Sincronizza il catalogo. Il bot e la registrazione locale funzionano anche senza la wiki online.

Non mettere token, codici dispositivo o registrazioni nella cartella del repository. Inserisci le credenziali nell’app sul tuo PC. Le chiavi sono protette tramite Windows DPAPI per l’utente corrente.

## La sera della sessione

Con Chronicle aperto sul PC, entra in vocale e usa **Avvia registrazione** oppure `/sessione avvia` su Discord. Il bot avvisa il gruppo prima della registrazione e acquisisce le voci in elenco. Il pannello offre pausa, ripresa, nota e stato. Con `/sessione termina` le tracce sincronizzate passano alla trascrizione. Un mix WAV resta disponibile nello stesso archivio come copia di ascolto. Se il collegamento cade, controlla il pulsante **Recupera**. Il mix condivide la sorgente delle tracce, quindi un’interruzione può interessare entrambi.

Lascia acceso il PC e disattiva la sospensione per la durata della partita. Tre ore con quattro persone richiedono circa 1,73 GB per i WAV e altro spazio temporaneo. Alla prima registrazione importante è prudente tenere anche la propria registrazione di riserva.

## Dal microfono di Foundry

Con il [modulo Foundry 14](../integrations/khuzoe-chronicle/README.md) attivo, apri il microfono tra i controlli dei token. **Avvia**, **Pausa**, **Riprendi** e **Termina ed elabora** controllano il bot. Il modulo invia nomi, ID e data di gioco, senza chat, tiri o statistiche.

- **Cripta di Sangue** usa il pannello da DM con origine locale e chiave già abbinata. Il modulo è installato in DEV TEST.
- **Mago Folle** e **Oltre il Velo** richiedono che il rispettivo DM installi e attivi il modulo nel proprio mondo. Per ciascuna, in **Impostazioni → Foundry · Giocatore** scegli campagna e operatore, premi **Genera codice** e incollalo entro dieci minuti nella finestra del microfono su `127.0.0.1:47842`. Puoi farlo mentre il bot è collegato a Cripta.

Il codice è monouso. Le volte successive basta aprire Chronicle sul PC, entrare nel vocale e premere **Avvia** dal microfono. Il bot cambia campagna solo quando è libero. Aprire il pannello non avvia la registrazione. Il giocatore deve essere nel vocale con il proprio account autorizzato anche per **Riprendi**.

Lo stesso profilo del browser riconosce il mondo e l’utente Foundry anche se cambiano IP e porta. In caso di cambio di browser, cancellazione dei dati locali o ricreazione dell’account o del mondo, usa **Revoca** e abbina di nuovo la sola campagna interessata. Il pannello locale può terminare la registrazione anche se Foundry si disconnette.

## Registrazioni precedenti

Con **Importa**, scegli un file misto o più tracce della stessa partita. Verifica la data reale prima dell'importazione. Per un video viene estratto il primo flusso audio. È possibile indicare il nome di ciascuna traccia e il ritardo in secondi. Lascia il nome vuoto per un file con più voci.

Nella scheda **Trascrizione** puoi riascoltare una battuta, correggere il testo, assegnare il parlante a un segmento o associare una voce stimata a un nome. L’[opzione pyannote](media/README.md) richiede l’accettazione delle condizioni del modello da parte del titolare dell’account. Per voci sovrapposte o incerte, lascia l’attribuzione aperta. I documenti con testo selezionabile, i sottotitoli e le bozze JSON sono accettati. Per le scansioni serve prima il riconoscimento del testo.

Il programma riconosce le stesse sorgenti anche se rinominate o selezionate in ordine diverso. Due esportazioni differenti della stessa serata possono avere impronte diverse. In caso di coincidenza della data ti avvisa prima della conferma. Per aggiungere la bozza a una registrazione esistente, apri la sessione e usa **Trascrizione → Usa Astra manualmente → Associa una bozza**.

## Dalla trascrizione al diario

| Operazione | Dati e destinazione |
| --- | --- |
| **Mostra ricordi** | Cerca sul PC tra sessioni recenti, piste aperte, dossier, luoghi e missioni della campagna. Mostra il contesto selezionato. |
| **Analizza con Astra** | Invoca Codex CLI con accesso ChatGPT, modello `gpt-6.3-astra` e ragionamento `max`. Invia testo, nomi, note, riferimenti scelti e istruzioni. Consuma quota dell’abbonamento. Se l’accesso è assente o la quota è esaurita, la trascrizione resta disponibile. Le chiavi API sono escluse. |
| **Usa Astra manualmente** | Genera un file TXT con istruzioni, schema, ricordi e trascrizione. Allegalo alla tua chat se vuoi usare quella modalità. Importa la risposta JSON nella stessa scheda. Verifica il contenuto prima di condividere il pacchetto. |
| **Scrivi a mano** | Compila le scene e le piste senza alcuna analisi esterna. |
| **Conferma in memoria** | Crea una copia SQLite precedente alla modifica, genera PDF e Markdown e aggiorna la memoria locale. |
| **Pubblica sulla wiki** | Invia al Worker solo il diario narrativo confermato e i collegamenti. Registra una revisione per la campagna selezionata. |

La trascrizione può contenere numeri e dialoghi fuori gioco. La cronaca deve conservare solo fatti narrativi, conseguenze, quantità utili agli indizi e scadenze. Il controllo automatico delle espressioni di combattimento è parziale. Verifica sempre la bozza quando hai dubbi.

La [ricerca semantica](semantic/README.md) si affianca alla ricerca testuale e al glossario. Per ritrovare una pista della sessione 8 nella 25 assegna alle due annotazioni lo stesso titolo di mistero. La prima resta aperta, la seconda può indicare una soluzione con la scena che la dimostra. Una corrispondenza di parole è un suggerimento. Il programma chiede la verifica della chiusura prima di consentire un aggiornamento automatico. I vecchi diari non strutturati sono ricercabili come testo.

Apri **Diario** per titolo, racconto, personaggi, punto di ripresa e dubbi locali. Usa **Piste e scadenze** per distinguere fatti, testimonianze e ipotesi e per collegare persone, oggetti, luoghi e missioni. La data di gioco corrisponde al termine della sessione nel calendario della campagna. Un termine relativo viene calcolato da quella data. Le scadenze vaghe restano tra gli impegni.

In **Conferma e wiki** controlla nomi, avvisi, scene e collegamenti. I capitoli dei dossier gestiti partono protetti. In modalità assistita scegli le annotazioni da mostrare. In modalità automatica compaiono le aggiunte consentite sotto il testo esistente. Per gli oggetti e i dossier precedenti rimane una cronologia separata. Il [manuale della wiki](../docs/chronicle-wiki.md) descrive permessi, calendario, collegamenti e missioni.

## Quanto automatizzare

Le opzioni sono disattivate al primo avvio. Collegamento iniziale del bot, invio di avvisi, analisi e pubblicazione si possono configurare per campagna. La registrazione inizia sempre da un comando esplicito. L’analisi automatica riguarda anche le importazioni quando hanno voci assegnate e nessun avviso. La pubblicazione automatica riguarda solo una nuova registrazione del bot con un primo passaggio completo, verifica online riuscita, diritti di modifica e assenza di dubbi. Un errore lascia la sessione consultabile per la ripresa. Per le prime partite conviene mantenere la conferma manuale.

## Archivio, copie e ripristino

L’archivio Windows predefinito è `%LOCALAPPDATA%\KhuzoeChronicle`, separato dalla wiki. Il server ascolta solo su `127.0.0.1:47842`. La finestra ottiene un accesso temporaneo all’avvio. Se il collegamento scade, riaprila dall’icona di Zoe.

* `Registrazioni` conserva le tracce Discord, il mix e le note.
* `Campagne\<campagna>\memoria.db` è il database SQLite. La cache semantica è ricostruibile. In `Importazioni` trovi le copie dei file, in `Sessioni\<id>\Diari` le esportazioni datate.
* **Annulla conferma locale** ripristina la memoria precedente e mantiene i file esportati. **Annulla pubblicazione** agisce esclusivamente sulla versione online. In caso di conflitto, sincronizza la wiki, riapri la cronaca e confronta le revisioni prima di scegliere la nuova base.
* **Crea backup** salva il database, incluse bozze e trascrizioni. Per includere gli originali, arresta Chronicle e copia anche le cartelle di registrazioni e importazioni su un supporto privato. Per ripristinare il database con Chronicle fermo, conserva prima una copia della cartella della campagna e sposta altrove i file `memoria.db`, `memoria.db-shm` e `memoria.db-wal` se presenti. Copia il backup della campagna come `memoria.db` e riapri l’app. Controlla lo stato online prima di pubblicare di nuovo.
* L’audio e il database sono file locali leggibili dall’utente Windows. Le credenziali hanno protezione DPAPI separata. Le copie di sicurezza non includono il token del bot o il codice dispositivo.

## Installazione su un altro PC e collaudo

Usa Windows x64, Node.js 22.14 o superiore con npm e .NET Framework 4.8. Conserva la struttura del repository. Da una copia pulita, fai doppio clic su **Installa.cmd**. Installa le dipendenze dai lockfile, FFmpeg, Whisper, il filtro del silenzio e il modello semantico, poi compila e controlla l’avviatore. I modelli richiedono rete per il primo download. Per la sola compilazione vedi [Windows](windows/README.md).

Dalla radice del progetto, `npm.cmd run test:chronicle` controlla app, importazione, registratore, modulo, Worker e integrazione wiki. Puoi indicare file reali con `CHRONICLE_TEST_AUDIO` e `CHRONICLE_TEST_PDF`. Il test `node chronicle/test/smoke-ui.mjs` richiede Playwright e Chromium. Accetta `CHRONICLE_PLAYWRIGHT`, `CHRONICLE_CHROME`, `CHRONICLE_PDF` e `CHRONICLE_DIARY`. I test usano archivi temporanei e servizi simulati per Discord e Astra. La prova della voce sul server e la pubblicazione sulla propria wiki richiedono configurazione reale.
