# Khuzoe Chronicle sulla wiki

## Cosa vedono i giocatori

Le cronache approvate sono disponibili ai partecipanti autenticati della campagna. La home mostra il punto di ripresa e gli impegni quando l’ultima sessione proviene da Chronicle. In **Sessioni** compare il resoconto completo, con un collegamento permanente basato sull’ID della registrazione. Il diario manuale conserva numeri, permessi, testo e modifiche. I nuovi resoconti usano la data della partita e non generano valori di esperienza o statistiche.

**Cronache** raccoglie quattro viste.

* **Cronologia** mostra le sessioni e i collegamenti alle schede.
* **Indagini** riunisce in ordine di gioco le annotazioni con lo stesso argomento. Per esempio, assegna alla domanda della sessione 8 e alla risposta della sessione 25 lo stesso titolo «La chiave del pozzo». Imposta la seconda annotazione su risposta e risolta. Un’ipotesi successiva senza stato lascia invariata la soluzione. I titoli ignorano maiuscole e spazi superflui. Varianti diverse vanno corrette in fase di revisione.
* **Legami** filtra le annotazioni per chi ha parlato o per chi è coinvolto. Le testimonianze e le ipotesi mantengono autore e categoria. Comparire nella stessa frase non implica amicizia o ostilità.
* **Impegni** riunisce scadenze, decisioni, domande e promesse. Con i permessi di modifica, **Valuta come missione** apre l’editor con una bozza da controllare e salvare. I successivi accessi aprono la stessa missione, identificata dalla sessione e dall’annotazione. Dopo il salvataggio la missione ha vita propria.

Per il calendario, `playedOn` è il giorno reale della partita. `gameDate` è la data del mondo di gioco, per esempio `1492-1-30` o `30 Hammer 1492`, con i nomi e la numerazione dei mesi della campagna. Una scadenza con `dayOffset` conta i giorni da quella data. Con `dayOffset: null`, Chronicle prova a interpretare `when` come data esatta. Un termine vago resta tra gli impegni. Le scadenze databili appaiono in sola lettura nel calendario. L’orologio Foundry rimane invariato.

## Protezione dei dossier

Su personaggi, oggetti, luoghi e missioni, **Storia nelle sessioni** apre gli sviluppi collegati e la loro fonte. Un collegamento esplicito tramite ID ha precedenza sul nome. La cronologia può mostrare anche riferimenti per nome esatto.

Nell’editor del dossier di un attore gestito, apri un capitolo e il controllo **Khuzoe Chronicle**. Salva il dossier dopo la scelta.

| Modalità | Integrazione |
| --- | --- |
| Protetto, predefinito | Il capitolo rimane com’è. La cronologia è in fondo alla scheda. |
| Assistito | Scegli le singole annotazioni da mostrare sotto il testo. Ogni scelta vale per quella revisione. Dopo una correzione o un annullamento, verifica e seleziona di nuovo le note interessate. |
| Automatico | Sotto il testo compaiono fatti, decisioni e risposte riferiti all’attore con un collegamento confermato alla scheda. |

I capitoli dei dossier segreti sono esclusi. La scelta è salvata nel profilo sotto `block.chronicle`. Il testo aggiuntivo viene letto dalle pubblicazioni visibili al lettore. Tornare a **Protetto** rimuove le integrazioni dalla vista e conserva il testo originale. Gli oggetti e le schede precedenti al sistema di attori gestiti hanno la cronologia separata.

## Attivazione tecnica

Il Worker usa il database D1 esistente `POLL_DB` e l’accesso della wiki. La migrazione `workers/main-worker/migrations/0009_chronicle.sql` aggiunge una tabella di revisioni. L’audio, le trascrizioni e le bozze restano nel programma locale. La wiki conserva il testo narrativo approvato, lo storico delle versioni e l’identificativo dell’autore della pubblicazione.

1. Dalla radice del repository esegui le prove offline con Node 22.14 o successivo.
2. Nella directory `workers/main-worker` installa le dipendenze ed esegui le migrazioni locali per una prova.
3. Per la produzione controlla il database, le migrazioni pendenti e il backup. Applica la migrazione remota, pubblica il Worker e distribuisci i file statici della wiki con la procedura abituale. Queste operazioni cambiano i servizi online.
4. Verifica con una singola cronaca in una campagna di prova. Dopo la pubblicazione, ricarica Sessioni, Cronache e una scheda collegata. Annulla la pubblicazione nel programma e ricarica le viste per controllare che il testo manuale resti intatto.

```powershell
node --experimental-default-type=module scripts/test-chronicle-wiki.mjs
# Dopo aver installato le dipendenze in chronicle, prova anche il client locale.
node --experimental-default-type=module scripts/test-chronicle-wiki.mjs --client
npm.cmd run test:calendar
npm.cmd run test:auth
Set-Location workers/main-worker
npm.cmd ci
npx.cmd wrangler d1 migrations apply khuzoe-wiki --local
```

Per la distribuzione autorizzata in produzione, dalla directory del Worker

```powershell
npx.cmd wrangler d1 migrations list khuzoe-wiki --remote
npx.cmd wrangler d1 migrations apply khuzoe-wiki --remote
npm.cmd run deploy
```

## Contratto di pubblicazione

Ogni richiesta usa `Authorization: Bearer …` e `?campaign=<id>`. Le scritture richiedono un editor della campagna e un corpo JSON con `campaignId` coincidente.

| Operazione | Dati |
| --- | --- |
| `GET /api/chronicle` | `data` contiene le versioni attive. Gli editor ricevono in `history` anche gli ID ritirati, con revisione corrente e stato. |
| `POST /api/chronicle/publish` | `{ campaignId, record, expectedRevision }`. La prima revisione attesa è zero. |
| `POST /api/chronicle/undo` | `{ campaignId, id, expectedRevision }`. Ripristina la versione pubblicata precedente o ritira la prima. |

Entrambe le scritture restituiscono `id`, `revision` e `active`. Un nuovo invio della medesima operazione dopo una risposta persa è idempotente. Il conflitto `409` richiede di confrontare lo stato online con la copia locale. Il codice `MIGRATION_REQUIRED` indica che occorre verificare il binding e la migrazione. Finché il servizio è assente, le altre sezioni della wiki continuano a usare i propri dati.

L’annullamento pubblica una nuova revisione che punta a quella precedente. Il diario locale, le revisioni D1 e le missioni salvate manualmente vengono conservati. Il Worker accetta solo i campi previsti da `normalizeChronicle` e limita il corpo a 512 KiB. La revisione del contenuto dei campi narrativi rimane importante perché una frase può contenere dettagli superflui.
