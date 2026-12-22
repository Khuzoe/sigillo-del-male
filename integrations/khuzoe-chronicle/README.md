# Khuzoe Chronicle per Foundry 14

Il microfono nella barra dei token apre i comandi del registratore Discord. Chi registra tiene aperta l’app Windows sullo stesso PC in cui usa il browser. Le voci vengono acquisite da Discord. Foundry fornisce soltanto nomi e data di gioco, senza tiri, chat, statistiche o testi dei diari.

## Per il DM che ospita la partita

1. A Foundry chiuso, estrai lo ZIP direttamente in `Data/modules` nella cartella dati di Foundry. Il percorso finale deve essere `Data/modules/khuzoe-chronicle/module.json`, senza una seconda cartella omonima.
2. Riavvia Foundry 14, apri il mondo, abilita **Khuzoe Chronicle** in **Gestione moduli** e salva. Chi è già collegato deve ricaricare il mondo.
3. Se a registrare è un giocatore, il tuo lavoro finisce qui. Sul server basta il modulo. L’app Windows, le credenziali Discord e il codice restano al giocatore. Non occorre aprire altre porte o avere un IP fisso.

Il microfono è visibile agli utenti del mondo. Per controllare una registrazione servono un abbinamento valido e il PC dell’operatore. È disponibile anche **Impostazioni → Khuzoe Chronicle → Apri registratore** e una scorciatoia configurabile.

## Come giocatore, una volta per campagna

1. Apri **Khuzoe Chronicle** sul tuo PC. In **Impostazioni → Foundry · Giocatore** scegli la campagna e il tuo nome tra gli operatori autorizzati. Puoi scegliere anche se il bot è collegato a un’altra campagna.
2. Premi **Genera codice** e **Copia**. Il codice vale dieci minuti e si usa una sola volta. Per quella campagna un nuovo codice annulla quello in attesa.
3. Entra in Foundry con il tuo account giocatore e premi il microfono tra i controlli dei token. Consenti la finestra popup se il browser la blocca.
4. Verifica mondo e utente. Incolla il codice solo nella finestra locale `http://127.0.0.1:47842/giocatore` e premi **Abbina**. Controlla che appaia la campagna scelta. Non inserire il codice nella pagina del DM o in chat.

Chronicle riconosce insieme il mondo, l’utente Foundry e il profilo del browser. Conserva sul PC una credenziale locale del browser e la sua impronta in Chronicle. L’IP, la porta e il nome del server possono cambiare. In caso di discordanza con l’ID di campagna fornito da Wiki Sync, verifica l’impostazione con il DM. Wiki Sync e Khuzoe Calendar sono facoltativi.

Se cambi profilo del browser, cancelli i dati di `127.0.0.1`, ricrei il mondo o cambi account, usa **Revoca** nella stessa sezione dell’app e ripeti l’abbinamento della sola campagna interessata. È disponibile un collegamento giocatore per campagna. Evita la navigazione privata se vuoi conservarlo.

## Se registri come DM sul tuo PC

1. Configura il bot e i partecipanti nell’app Windows. Se hai già abbinato il tuo mondo da DM, la chiave esistente rimane valida.
2. Nel client GM apri il microfono tra i controlli token oppure **Impostazioni → Khuzoe Chronicle → Apri registratore**. È disponibile anche una scorciatoia configurabile.
3. Riporta l’origine visualizzata nella finestra, compresi protocollo e porta, in **Impostazioni → Foundry · DM** per la campagna interessata. Autorizza solo il sito Foundry di cui ti fidi. Genera la chiave di abbinamento della campagna.
4. Incolla il codice nel pannello e premi **Salva e verifica**. Il modulo usa l'ID campagna di Khuzoe Wiki Sync quando disponibile. In sua assenza inseriscilo nel campo manuale. Un eventuale avviso del browser sull'accesso alla rete locale riguarda il collegamento al PC tramite `http://127.0.0.1:47842/foundry`.

Il codice rimane nelle impostazioni del client, accessibili ai moduli dello stesso mondo. Su un dispositivo condiviso scegli **Dimentica codice** al termine e rigeneralo nell'app per revocarlo. Usa esclusivamente il codice Chronicle. Il token del bot resta nell'app Windows.

## Utilizzo

Entra nel vocale Discord della campagna. Premi **Avvia** e conferma il consenso del gruppo. Il bot passa alla campagna abbinata se è libero. Se sta registrando o è in pausa in un’altra campagna, i comandi rimangono bloccati. Come giocatore devi essere nel vocale con l’account autorizzato per avviare o riprendere.

**Pausa**, **Riprendi** e **Termina ed elabora** controllano lo stesso registratore dei comandi Discord. **Aggiorna** rilegge lo stato. Chiudere la finestra non interrompe la sessione. In caso di timeout verifica lo stato del registratore prima di ripetere un comando.

**Invia nomi e data**, **Avvia** e **Termina ed elabora** trasmettono al PC i nomi, gli ID e il tipo di un massimo di 1000 voci. Hanno priorità la scena attiva e gli attori dei token visibili, seguiti da PG e PNG del mondo, oggetti del mondo e oggetti dei PG. La data proviene da Khuzoe Calendar se disponibile. Per calendari personalizzati il numero del mese deriva dall'ordine nella definizione della campagna.

Da giocatore si usano il nome di navigazione della scena, quando disponibile, le schede consultabili almeno come osservatore e gli oggetti identificati dei propri PG. L’app Windows deve restare attiva. Se chiudi Foundry puoi comunque terminare dal pannello locale già aperto, da Chronicle o da Discord. Per riprendere tramite Foundry dopo aver ricaricato il mondo, riapri il microfono.

## Test offline

I test si trovano nel progetto di sviluppo. Dalla radice usa `npm run test:chronicle` per il modulo e il servizio locale. Con Playwright e Chromium disponibili, `node chronicle/test/smoke-player.mjs` prova i pulsanti con due mondi simulati e il cambio di indirizzo.
