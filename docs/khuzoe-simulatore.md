# Khuzoe · Simulatore locale delle automazioni

Apri [Simulatore](../output/khuzoe-blocks/simulatore.html) oppure scegli **Apri simulatore** nel [catalogo locale](../output/khuzoe-blocks/catalogo.html). Ogni operazione del catalogo ha anche un collegamento ai programmi che la usano.

Il file HTML contiene il motore, i contratti e l’indice dell’SDK 0.56.2. Non richiede un account, una sessione Foundry o una connessione a servizi esterni. L’interfaccia non salva automaticamente le modifiche.

## Prima prova

1. Scegli **Flash of Genius** e premi **Avvia prova** in modalità guidata.
2. Nella vista **Mappa**, accetta la reazione. Controlla la seconda verifica della portata, la prenotazione della risorsa e il bonus di +4.
3. Avvia una nuova prova. Mentre il simulatore chiede se vuoi reagire, trascina Theldarion oltre 30 piedi da Valdor e accetta. La prenotazione e il bonus devono sparire.
4. Premi **Rivedi** per seguire la prova a partire dal primo passaggio o spostati con le frecce. Puoi attivare **Dettagli tecnici** per leggere le verifiche interne.

Per provare **Heat Metal**, seleziona la fase di contatto dopo i danni. Lasciando cadere l’oggetto si salta il tiro salvezza. Per **Blade Flourish** sono disponibili separatamente la scelta dello stile e la risoluzione del dado extra. In **Zealous Presence** la conferma rifiutata consente di osservare il rimborso.

## Giocare sulla mappa

1. Apri [Fireball](../output/khuzoe-blocks/simulatore.html?mappa=standard.spell.2024.fireball). La corona indica **Chi agisce**. Per cambiare personaggio usa il menu sopra la griglia. I controlli **+** e **−** permettono di aggiungere o togliere pedine, da 2 a 10 in totale.
2. Trascina un token per spostarlo. Con **A mano** clicca sui bersagli. Le azioni singole cambiano bersaglio al clic, quelle di gruppo aggiungono o tolgono la pedina dalla selezione. Con un’area clicca per scegliere il centro o la direzione. La lista sotto la griglia mostra le distanze da chi agisce. Puoi usare anche Tab, le frecce e Invio.
3. Premi **Avvia prova** in modalità **Guidata**. Per Fireball tira una volta o inserisci il totale, poi scegli la salvezza di ciascun bersaglio. Con 29 danni, chi supera la salvezza subisce 14 danni. In **Automatica** senza esiti registrati il simulatore usa il danno medio arrotondato per difetto e alterna salvezze fallite e superate come dati di esempio.
4. Prova anche [Mani Brucianti](../output/khuzoe-blocks/simulatore.html?mappa=native.burning-hands). Il cono parte da chi agisce. Il programma ripete i passaggi della salvezza e dei danni per ciascuna pedina coinvolta. Muovi un token fuori dal cono, poi ripeti per confrontare i risultati.

Il campo ha 16 × 10 caselle da 5 piedi, anche in diagonale, senza pareti o dislivelli. Le aree si misurano dal centro delle pedine. Un cerchio usa il raggio, un quadrato il lato, un cono di 90° e una linea larga 5 piedi usano la lunghezza. Cerchio e quadrato possono coinvolgere chi agisce. Le sagome sono impostazioni della prova e non modificano la capacità.

La mappa fornisce al programma distanze, identificativi e destinatari quando i blocchi li richiedono. Le selezioni speciali, come gruppi esterni o ripartizioni esplicite, restano affidate ai dati dello scenario. La griglia non introduce controlli di portata o attacchi aggiuntivi. I movimenti dichiarati da un giocatore restano una scelta separata dal trascinamento.

**Ritratti** torna alla prova con risposte preimpostate. Per conservare la mappa, usa **Esporta** nella vista **Mappa**. Lo scenario conserva la disposizione di partenza e, dopo la prova, anche spostamenti effettuati durante le reazioni e salvezze di gruppo.

## Serie di attacchi

Dal catalogo, cerca `counter.streak` e apri il [pugno di esempio](../output/khuzoe-blocks/simulatore.html?blocco=counter.streak). Seleziona **Prima di questo attacco** per confrontare un primo colpo, un successo precedente, un mancato interposto o un cambio di bersaglio o di turno. In modalità automatica il tiro attuale è un critico con TS fallito. La serie determina soltanto la Benedizione.

Ogni prova ricostruisce la serie da `input.sequence.previous`, in ordine cronologico, con un massimo di 256 tentativi. Per esempio `{"previous":[{"hit":true},{"hit":false}]}`. Puoi specificare `attacker`, `target`, `turn` ed `event` come identificativi di testo in `input.sequence`. I tentativi precedenti ereditano attaccante, bersaglio, turno e famiglia se omessi, con un ID evento distinto assegnato automaticamente. Il simulatore calcola l’esito di `counter.streak` e rifiuta una risposta impostata manualmente in `replies`.

## Modalità

| Modalità | Come procede |
| --- | --- |
| Guidata | Chiede scelte, tiri e conferme di transazioni. Usa le altre risposte previste, quando ci sono. |
| Passo a passo | Si ferma a ogni chiamata esterna, comprese quelle senza risultato. I calcoli interni procedono automaticamente. |
| Automatica | Riproduce le risposte impostate. Se manca un dato necessario, si ferma e lo chiede. |

Per i tiri semplici si può inserire il totale oppure tirare i dadi. Il generatore locale supporta formule come 2d8+3, fino a 100 dadi. Critici e formule ambigue richiedono l’inserimento manuale.

## Leggere il risultato

La libreria contiene 14 esempi pronti, compreso il pugno. Nella scheda **Tutti** puoi cercare anche tra i 7.228 programmi dell’SDK per nome, alias, evento, operazione o ID e filtrare per edizione. I 2.093 profili dell’indice includono 331 profili parziali. Un programma può essere una sola fase o essere condiviso da più capacità.

I ritratti della wiki rappresentano i ruoli nella prova. Il nome sotto ciascuno spiega chi sta agendo. Danni, cure e altri effetti riconosciuti compaiono accanto a chi li riceve. Il riepilogo racconta anche i tiri e le scelte. **Rivedi** percorre gli esiti già registrati senza effettuare nuovi tiri. **Modifica la prova** permette di cambiare i valori e riprovare.

Il motore calcola le condizioni, le formule e le chiamate dei programmi. Per le interazioni con il mondo di gioco usa risposte simulate. Le richieste di modifica nella traccia rappresentano ciò che riceverebbe un adattatore. Una richiesta di danno non prova che le difese di uno specifico attore siano state applicate. Una prova conclusa può restituire false, null o nessun valore. Questi esiti sono legittimi e dipendono dal programma.

Se manca un dato, puoi compilare i campi della prova. Alcuni valori servono solo in determinate circostanze. Per più destinatari scegli quanti sono. Se occorrono dati individuali, inseriscili nelle opzioni avanzate.

## Ripetere e scambiare una prova

- **Avanzate** in **Prepara la prova** modifica dati iniziali, risposte e gruppi di destinatari. Le risposte sono elenchi in ordine di chiamata per operazione. Due verifiche della distanza possono avere risposte diverse.
- **Esporta** scarica uno scenario. Dopo una prova conclusa include le risposte effettivamente usate. In **Dettagli tecnici**, **Scarica il resoconto JSON** aggiunge i passaggi osservati e il risultato.
- **Importa** accetta uno scenario o una traccia con lo stesso formato e la stessa versione dei contratti. Il simulatore ricostruisce la traccia eseguendo il programma. Per riprodurre le scelte senza conferme selezionare **Automatica**.
- **Avanzate** nella **Libreria** accetta un manifesto autonomo di massimo 192 regole del formato SDK 1. Includere i sottoprogrammi richiamati. L’[editor visuale](khuzoe-editor.md) li include automaticamente quando si apre un programma dell’archivio. Evitare dati riservati nei file da condividere.

La prova si svolge in un Web Worker locale. Una valutazione è limitata a 1.200 passaggi, 40 destinatari per iterazione e 750.000 caratteri per scenario o traccia di eventi. Dopo 15 secondi di calcolo continuo viene riavviato il worker. Il tempo passato ad attendere le risposte non conta. **Interrompi** usa il segnale di annullamento del motore, così una prenotazione ancora pendente può essere compensata nella traccia.

## Rigenerazione e verifiche

Dalla radice della wiki, con Node.js 22 e la dipendenza esbuild del Worker già installata, eseguire i seguenti comandi locali.

```sh
node scripts/khuzoe-catalog/build.mjs --check
node scripts/khuzoe-catalog/review.mjs
node scripts/khuzoe-simulator/build.mjs
node scripts/khuzoe-simulator/build.mjs --check
node --test scripts/khuzoe-simulator/*.test.mjs
```

Gli artefatti rimangono in `output/khuzoe-blocks/`, esclusa da Git. Nessun comando avvia una distribuzione. Gli script verificano le impronte del runtime e degli indici. Solo nella copia in memoria preparata per il worker viene aggiunta un’osservazione dei passaggi e delle compensazioni. La suite confronta i 13 esempi SDK anche con il runtime originale. La verifica dei controlli della pagina usa un DOM di prova senza rendering grafico.
