# Khuzoe · Catalogo condiviso dei blocchi

La wiki può leggere e convalidare i blocchi dall’editor, dal Worker e dai test usando lo stesso modulo ESM. L’importazione non carica gli archivi delle capacità, non registra eventi e non esegue richieste di rete. Il catalogo è consultabile anche [in locale](../output/khuzoe-blocks/catalogo.html) dopo la generazione del rapporto.

L’editor locale, il simulatore e Astra usano il catalogo di blocchi versione 2. La base è l’SDK 0.56.2 in formato 1. Il catalogo 4 del sito e i flag `composition: 1` restano separati. La versione dell’SDK e l’impronta delle firme originali restano invariate per conservare le bozze precedenti.

## Consultare il contratto

```js
import {
  catalog, search, operation, contractFor, schemaFor,
  validateArgs, validateResult, checkManifest
} from './assets/js/shared/khuzoe-blocks/index.mjs'

const offerte = search('reazione', {kind:'choice'})
const firme = operation('reaction.offer').variants
const conferma = contractFor('reaction.offer', ['label','bonus'])
const schema = schemaFor('reaction.offer')

const args = validateArgs('reaction.offer', {label:'Flash of Genius', bonus:4})
const risposta = validateResult('reaction.offer', args, true)
```

- `catalog.operations` contiene 435 operazioni dell’SDK e una estensione locale, per 902 firme. `catalog.extensions` elenca gli ID aggiunti dalla wiki. `kind` raggruppa i blocchi in letture, scelte, tiri, modifiche, controllo del flusso e messaggi. L’applicazione verifica la disponibilità e le autorizzazioni prima di eseguire un programma.
- Ogni elemento di `variants` descrive un insieme **esatto** di campi obbligatori. Per disegnare il modulo di inserimento usa `contractFor(id, fields)`. I parametri sull’operazione riassumono più firme e possono avere tipi più ampi. I nomi delle risorse e i valori dipendenti dal contesto vengono risolti dall’applicazione.
- `types` e `returns` indicano le alternative. `integer` è un sottoinsieme di `number`. I numeri devono essere finiti. `null` è un valore esplicito, `void` indica assenza di risposta. Per i risultati facoltativi il motore converte una risposta assente in `null` quando la assegna. `readsResult` indica se almeno un chiamante nell’export acquisisce il risultato. `resultPaths` elenca le proprietà consultate dai programmi e può contenere percorsi specifici di un ramo. Non implica che siano sempre presenti.
- Le unità esplicite includono `ft` per i piedi, `s`, `ms`, `d` per il tempo, `hp` per i punti ferita, `dice` per i dadi e `faces` per le facce. Quando l’unità dipende dal programma, il campo rimane senza unità. Oggetti e liste privi di uno schema più specifico sono dati JSON opachi. I vincoli interni vanno aggiunti quando sono noti.
- `schemaFor` produce JSON Schema 2020-12 per gli argomenti già risolti. `validateArgs` controlla anche le relazioni fra campi. `validateResult` controlla la risposta rispetto alla firma e alle opzioni offerte. Entrambi restituiscono una copia immutabile del valore accettato oppure sollevano un errore. Verificare sempre i dati risolti prima di chiamare una porta e i risultati utilizzati prima di proseguire.
- `catalog.instructions`, `operators`, `syntax` e `limits` descrivono le tre istruzioni interne, i 25 operatori, i riferimenti, le condizioni, le transazioni e i limiti del linguaggio. Per un operatore variadico il tipo del primo operando si ripete. Il risultato `inferred` dipende dai rami o dal valore accumulato.

## Contare i colpi

`counter.advance` mantiene il conteggio cumulativo di Psychic Strike. Riceve soltanto i colpi riusciti e tiene un conteggio indipendente per bersaglio nello stesso turno. Per esempio, colpire A, mancare e colpire ancora A raggiunge la soglia 2.

`counter.streak` riceve ogni attacco risolto, inclusi i mancati, prima della guardia sul colpo a segno. Un mancato interrompe la serie. Passare da A a B apre una nuova serie su B. La soglia si attiva una sola volta nella serie. Un attacco annullato non viene registrato.

Per un adattatore esterno, importa `createStreakCounter` da `index.mjs` e crea una funzione per combattimento. Chiamala in ordine con `record({family, threshold, hit}, {attacker, target, turn, event})`. La famiglia e gli identificativi sono stringhe non vuote. Il turno deve distinguere anche round diversi. Riutilizza lo stesso ID evento per le notifiche duplicate dello stesso attacco. La memoria vive nell’istanza locale. Spetta all’adattatore fornire una sorgente di eventi ordinata e condivisa fra i client. L’SDK Foundry 0.56.2 richiede un adattatore per questa estensione prima dell’uso in partita.

## Verificare una bozza

```js
const view = checkManifest({version:1, rules:[{
  id:'example.range', on:'example.use', steps:[
    {op:'token.within', args:{feet:30}, as:'near'},
    {op:'return', args:{value:{$ref:'near'}}}
  ]
}]})
const porteRichieste = view.describe('example.range').ports
```

Il controllo compila il grafo con l’elenco delle operazioni ammesse e verifica anche i programmi collegati. Non esegue le automazioni. Valuta i calcoli costanti chiusi con il runtime originale, senza porte. I dati dipendenti da `input`, dai cicli o dagli esiti dei tiri possono essere verificati solo in parte. I conteggi `resolved` e `deferred` riguardano gli argomenti, comprese le compensazioni. Una bozza valida richiede comunque controlli a esecuzione avvenuta sui risultati, autorizzazioni e disponibilità di risorse.

Per le transazioni il catalogo richiede il modello usato dai programmi esportati. Un `resource.pay` con `rollback: "resource.refund"` registra il risultato con `as` e lo controlla subito con `guard`. Il pagamento condizionale ammette anche la guardia `or(not(condizione), pagato)`. La conferma usa `flow.commit` con `commit: true`, risultato nominato e guardia immediata sul risultato o su `ne(risultato, false)`. Il runtime possiede la ricevuta e gestisce la compensazione.

## Verifica e aggiornamento locali

Eseguire con Node.js 22 dalla radice della wiki.

```sh
node scripts/khuzoe-catalog/build.mjs --check
node --test scripts/khuzoe-catalog/test.mjs
node scripts/test-khuzoe-catalog.mjs
node scripts/khuzoe-catalog/review.mjs
```

La copia locale dell’export è in `output/khuzoe-blocks/0.56.2/`, esclusa da Git. Servono i sette file elencati in `scripts/khuzoe-catalog/sdk.lock.json`. Si può indicare una cartella diversa come argomento di `build.mjs` e tramite `KHUZOE_SDK` per i test. Il rapporto HTML è facoltativo e resta in `output/khuzoe-blocks/`. I moduli sotto `runtime/` provengono dallo stesso export. Il client per consultare i profili è importabile separatamente da `runtime/client.mjs`.

Per cambiare SDK, confrontare i file e i contratti, revisionare la versione e le impronte SHA-256 nel lock dopo la normalizzazione CRLF a LF. Aggiornare le descrizioni in `operations-*.txt`, le etichette in `fields.txt`, i vincoli in `constraints.mjs` e `nested.mjs` e i test di parità. Ogni riga delle operazioni contiene ID, categoria, tipi di risultato, titolo, descrizione e parametri separati da barre verticali. Rigenerare con `node scripts/khuzoe-catalog/build.mjs` prima dei controlli. Il generatore rifiuta modifiche inattese all’export, operazioni o parametri senza definizione e risultati mancanti dove il programma li legge.

I 7.228 programmi sono fasi e sottoprogrammi. Dei 2.093 profili nell’indice, 331 risultano parziali nell’export. I test verificano forma, dipendenze e alcuni flussi con adattatori in memoria. La copertura delle firme non certifica il comportamento in gioco di ogni profilo.
