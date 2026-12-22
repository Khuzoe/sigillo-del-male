# Importazione e trascrizione locale

Per una nuova sessione Discord, conviene usare le piste sincronizzate dal registratore di Chronicle. Se hai un unico file audio o video, puoi importarlo direttamente. Il video serve solo come sorgente audio. Se non conosci i parlanti, lascia vuoto il nome della pista e verifica le attribuzioni durante la revisione.

## Installazione autonoma

Da PowerShell, nella radice del progetto, con Node.js 22.14 o superiore su Windows x64, esegui questi comandi una volta. Se il programma è già installato e la diagnostica trova i componenti multimediali, puoi saltare questa sezione.

```powershell
npm.cmd ci --prefix chronicle/media --ignore-scripts
powershell.exe -NoProfile -ExecutionPolicy Bypass -File chronicle/media/setup.ps1
```

Il secondo comando installa FFmpeg, whisper.cpp, Whisper multilingue Base quantizzato e Silero VAD in `%LOCALAPPDATA%\KhuzoeChronicle\Media`. Controlla gli hash SHA-256 dei download. Non modifica il PATH. Per provare un modello più grande, ripeti il secondo comando aggiungendo `-Model small`. Chronicle preferisce Small se sono presenti entrambi. Puoi scegliere un altro modello multilingue GGML nelle impostazioni.

Durante l'importazione i file restano sul PC. Ogni pista viene convertita in un WAV temporaneo da 16 kHz, circa 346 MB per tre ore. Le piste vengono elaborate una alla volta. Alla fine di ogni pista, anche in caso di annullamento, il convertitore rimuove la propria cartella temporanea. Le sorgenti e la trascrizione salvate dal programma restano disponibili per la revisione.

## Una sola pista con più voci

La trascrizione funziona anche senza riconoscimento automatico dei parlanti. L'opzione aggiuntiva usa [pyannote Community-1](https://huggingface.co/pyannote/speaker-diarization-community-1). Richiede spazio per PyTorch e i modelli, un'installazione Python compatibile con pyannote 4, l'accettazione delle condizioni del modello su Hugging Face e un token di lettura per il primo download.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File chronicle/media/setup-speakers.ps1 -Python python.exe
```

Il programma di installazione chiede il token senza mostrarlo. Attiva l'opzione di riconoscimento nelle impostazioni di Chronicle. Durante la trascrizione la procedura imposta la modalità offline, disattiva la telemetria di pyannote e usa la cartella locale `community-1`. I nomi `SPEAKER_00`, `SPEAKER_01` identificano voci stimate nella singola registrazione. Usa le anteprime per assegnare i nomi. I segmenti ambigui possono restare senza attribuzione. Se manca il modello o se la separazione fallisce, Chronicle conserva il testo con un avviso.

## Integrazione e verifiche

- `transcribe({tracks, directory, settings, glossary, signal, onProgress})` restituisce `{segments, warnings}`. Ogni segmento contiene `start` ed `end` in secondi, `speaker`, `text` e, per più piste, `trackIndex` a partire da zero.
- Ogni pista accetta `path`, `character`, `name`, `discordId`, un eventuale `offset` positivo in secondi e l'indice `stream` della traccia audio interna. Per impostazione predefinita viene letto il primo flusso audio. Le attribuzioni fornite dal registratore Discord hanno priorità.
- Per TXT e Markdown in UTF-8 si ottiene un segmento. Nei PDF con testo selezionabile si ottiene un segmento per pagina non vuota. Esegui prima l'OCR per le scansioni. I file SRT e VTT conservano gli orari. I documenti sono dati da leggere, non comandi.
- `diagnose(settings)` controlla la presenza locale dei programmi e dei modelli. `previewClip({path, start, end, settings, signal})` genera in memoria al massimo 20 secondi di audio WAV.
- `npm.cmd test --prefix chronicle/media` esegue le prove locali. Impostando `CHRONICLE_TEST_AUDIO` e `CHRONICLE_TEST_PDF` con percorsi assoluti puoi aggiungere la trascrizione di un breve file parlato e la prova di lettura PDF.
- Con il modello semantico installato, `node chronicle/test/smoke-media.mjs esempio.wav [altra-pista.wav]` prova il server su una porta locale temporanea, compresi ricerca nella memoria, anteprima e controllo dei duplicati. Usa file brevi con parlato. La prova non avvia Discord, analisi esterne o pubblicazioni.
