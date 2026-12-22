# Registratore Discord di Khuzoe Chronicle

Il registratore usa Node ≥ 22.14 con discord.js, @discordjs/voice, la libreria DAVE inclusa e OpusScript. Fa parte del processo Windows di Chronicle. Non avvia connessioni fino al comando di collegamento o all'avvio automatico configurato nell'app.

## Configurazione

1. Crea un'applicazione bot dedicata dal [portale Discord](https://discord.com/developers/applications). Conservala sotto il tuo controllo. L'app Windows usa il token **bot**. Non inserire mai password o token di un account utente nei file del progetto.
2. Invita il bot al server con gli ambiti `bot` e `applications.commands`. Concedi **Visualizzare canali**, **Inviare messaggi**, **Incorporare link** nel canale del pannello e **Visualizzare canali**, **Connettersi** e **Inviare messaggi** nella chat del vocale. Usa un normale canale vocale. Non occorrono privilegi amministrativi né accesso al contenuto dei messaggi.
3. Attiva la modalità sviluppatore in Discord per copiare gli ID. Nella campagna di Chronicle indica server, vocale, canale di testo per gli avvisi, token e almeno un operatore. Per ogni persona che ha dato il consenso alla registrazione e all'elaborazione del testo, inserisci l'ID Discord, il nome e il PG o il ruolo. Premendo **Collega** si registra il comando `/sessione` nel server. Dopo aver modificato impostazioni e consensi, disconnetti e ricollega il bot.
4. Assicurati che l'intero gruppo sia d'accordo. Durante la prima prova fai parlare ogni partecipante e controlla che il numero di tracce salga. Il bot riceve solo le voci degli account elencati. Chi entra senza essere in elenco non viene registrato. Se il consenso viene meno usa **Pausa** o **Termina** immediatamente.

## Comandi

Gli operatori possono agire nel canale di testo configurato e nella chat del vocale. Per avviare e riprendere da Discord l'operatore deve anche essere nel vocale.

- `/sessione pannello` crea o aggiorna i pulsanti nel canale di testo.
- `/sessione avvia` pubblica l'avviso nella chat del vocale prima di connettersi.
- `/sessione pausa` e `/sessione riprendi` sospendono e riprendono la raccolta. I tempi delle note escludono le pause.
- `/sessione nota` aggiunge una nota testuale locale con l'istante corrente.
- `/sessione stato` mostra durata e numero di tracce. Il pannello si aggiorna circa ogni 30 secondi.
- `/sessione termina` chiude il vocale e consegna le tracce alla coda locale. Le notifiche di esito richiedono l'opzione corrispondente nell'app.

## File e recupero

Le cartelle locali `Registrazioni/rec-…` contengono file WAV PCM 16 kHz mono a 16 bit per ogni partecipante che ha trasmesso, un mix di riserva e `recording.json` con ID, nomi, note, cronologia tecnica e segnalazioni. Per tre ore e quattro persone prevedi circa 1,73 GB per i WAV incluso il mix, oltre allo spazio di lavoro dell'app. Il mix deriva dagli stessi pacchetti, quindi non copre eventuali interruzioni di Discord.

Gli utenti che arrivano tardi hanno silenzio all'inizio. L'allineamento usa un orologio monotono locale e tollera piccole oscillazioni di rete. Una disconnessione prolungata lascia i dati recuperabili. Arresti inattesi possono interrompere una traccia. **Recupera** ricostruisce le intestazioni e il mix dai campioni disponibili, quindi riprova la consegna alla campagna. Conserva una copia su un altro supporto se vuoi archiviare gli originali.

La [libreria vocale](https://discord.js.org/docs/packages/voice/main) segnala che Discord non documenta ufficialmente la ricezione audio. Prima delle sessioni lunghe verifica accesso e audio con una breve prova sul tuo server. All'occorrenza conserva anche una registrazione indipendente da importare.

## Test

Da questa cartella esegui `npm ci --ignore-scripts` e `npm test`. La prova usa un encoder/decoder Opus reale con campioni sintetici e simula Discord. Non si connette al server e non richiede credenziali.
