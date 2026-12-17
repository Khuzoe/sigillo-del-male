# Strumenti AI nella scheda NPC

Anche il proprietario di un personaggio può usare **Genera icone abilità** e **Traduci abilità**. Può confermare insieme più icone selezionate e approvare le traduzioni individualmente. Il Worker verifica la proprietà del personaggio. Gli altri strumenti sono riservati ai gestori della campagna. [Permessi e percorso del personaggio](player-ability-ai.md).

DM e admin aprono **Strumenti AI** dalla barra della scheda, in lettura o in modifica. Per un nuovo NPC crea prima la scheda di base dall’elenco e attendi la sincronizzazione con Foundry.

| Cosa vuoi fare | Comando | Esempio |
| --- | --- | --- |
| Aggiungere una singola mossa | Crea abilità | «Morde e avvelena per un round se il bersaglio fallisce un TS Costituzione». |
| Correggere una mossa | Modifica abilità | «Mantieni il tiro per colpire e i danni, aggiungi un TS Saggezza CD 15». |
| Preparare statistiche e mosse insieme | Modifica scheda NPC | «Guardiano di GS 5, un attacco e una reazione difensiva. Mantieni i nomi». |
| Completare tiri ed effetti nelle voci già presenti | Automatizza scheda | Lascia vuoto per esaminare tutta la scheda, poi scegli quali proposte applicare. |
| Configurare azioni descritte nel testo | Modifica scheda NPC → Converti un testo in abilità giocabili | Incolla le regole o lascia il campo vuoto per usare i testi sincronizzati. |
| Valutare idee senza applicarle | Suggerisci miglioramenti | Scegli una proposta da sviluppare. |

I pannelli **Traduzioni e bottino** e **Immagini e dossier** raccolgono gli altri strumenti disponibili. Generare anche l’icona è facoltativo. Attiva la casella solo se desideri inviare l’avatar come riferimento per l’immagine.

Nella richiesta indica sempre i vincoli importanti, come «nessun danno» oppure «solo se colpisce». L’AI propone i valori mancanti usando il profilo della creatura. Prima della conferma verifica i tiri configurati in **Foundry**, le regole in **Automazioni Khuzoe**, le stime e le eccezioni in **Da gestire al tavolo**. Il multiattacco rimane a discrezione del DM.

**Modifica abilità** mostra attacchi, capacità e incantesimi con ricerca per nome e tipo. Le capacità con modifiche in attesa di Foundry sono disabilitate. Il collegamento contestuale **Modifica con AI** resta anche sulle singole capacità e nell’editor completo.

**Suggerisci miglioramenti** permette di consultare o scartare l’analisi precedente anche senza un avatar attuale. **Scarta analisi** torna alla schermata iniziale e conserva lo scarto sul servizio; una nuova analisi richiede sempre il proprio clic esplicito.

**Genera token** usa l’avatar salvato per proporre un token circolare 1:1 con esterno trasparente; l’applicazione richiede **Usa questo token**. [Dettagli e verifica](npc-token-generation.md).

Il pannello apre i generatori esistenti, conservando gli stessi percorsi API, bozze, anteprime, conferme e callback di sincronizzazione. Aprire il pannello o scegliere uno strumento non avvia una generazione. Le azioni non disponibili mostrano il motivo: avatar mancante, modifiche non salvate, salvataggio in corso o modifica completa della scheda in attesa di Foundry. Il controller ricontrolla permessi, modifiche e identità dell’NPC prima di aprire lo strumento.

Nell’elenco NPC, **Genera NPC con AI** è visibile ai gestori anche senza attivare **Modifica**.

Verifica: `npm run test:npc-ai-tools`, `npm run test:avatar-generation`, `npm run test:ability-generation`, `npm run test:npc-reading`. Per la prova visiva: `node scripts/preview-npc-ai-tools.mjs --serve`, poi aprire `http://127.0.0.1:8769/output/npc-ai-tools-qa/1180.html` o `320.html`. L’analisi precedente e lo scarto sono simulati nella sessione del browser; token, icone e traduzioni hanno risposte locali simulate, mentre le altre scritture sono escluse dalla prova.
