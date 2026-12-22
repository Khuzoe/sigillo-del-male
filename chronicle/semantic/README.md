# Ricerca semantica nella memoria della campagna

La ricerca confronta la trascrizione con i testi disponibili nel catalogo della campagna. Può proporre un vecchio indizio anche se i giocatori usano parole diverse. Una corrispondenza è un suggerimento da verificare. Da sola non risolve un mistero e non modifica il dossier.

## Installazione autonoma

Con Node.js 22.14 o superiore nella radice del progetto, esegui una sola volta i comandi seguenti.

```powershell
npm.cmd ci --prefix chronicle/semantic --ignore-scripts
node chronicle/semantic/setup.mjs
npm.cmd test --prefix chronicle/semantic
```

Il programma di installazione scarica il modello [paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2) in formato ONNX quantizzato e il tokenizzatore, circa 135 MB complessivi, con revisione fissa e controllo SHA-256. Su Windows i file si trovano in `%LOCALAPPDATA%\KhuzoeChronicle\Models`. La ricerca usa solo CPU e file locali. Se il modello non è installato, `available()` restituisce `false` e `semanticSearch()` restituisce un elenco vuoto. La ricerca per nomi e parole rimane disponibile nel programma.

## Funzionamento

`semanticSearch({directory, docs, query, limit, signal})` accetta un catalogo di oggetti con `name` e `text`. Restituisce gli oggetti originali in ordine di similarità, fino a otto per impostazione predefinita. Il calcolo avviene in un processo separato che si può interrompere.

Il testo è suddiviso in finestre sovrapposte di 128 token. La ricerca confronta ogni finestra con quelle delle voci in memoria e usa la massima similarità coseno per voce. Oltre 1024 finestre di trascrizione o 64 per singola voce, seleziona un campione distribuito dall'inizio alla fine. Una trascrizione molto lunga può quindi perdere dettagli.

La prima ricerca calcola gli indici del catalogo. Le successive riusano i vettori invariati. Il file `semantic.sqlite` appartiene alla cartella di ciascuna campagna e contiene hash e vettori delle voci. Non conserva il testo di ricerca. Trattalo come dato privato. Se vuoi eliminare anche i vettori di vecchie versioni delle voci, a programma chiuso puoi rimuovere questa sola cache. Alla ricerca successiva verrà ricostruita.
