# Khuzoe Chronicle per Windows

Servono Node.js 22.14 o superiore nel PATH, Windows PowerShell 5.1 e .NET Framework 4.8. Dalla cartella `chronicle`, a programma chiuso, installa le dipendenze se mancano e ricompila.

```powershell
npm.cmd run setup
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\windows\build.ps1
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\windows\test.ps1
```

La compilazione incorpora le dieci dimensioni da 16 a 256 pixel di [zoe-chronicle.ico](zoe-chronicle.ico), la stessa icona usata dal pannello locale.

Per aggiornare l’icona, esporta il [ritratto di Zoe del bot](../discord/assets/zoe-chronicle-v2.webp) in un PNG quadrato locale di almeno 256 px e passa il percorso a `build.ps1` con `-PortraitPath`. Il comando rigenera il file ICO e ricompila l’eseguibile. Conserva nel repository il ritratto WebP e l’icona ICO.

Il test usa un processo Node fittizio. Verifica icona, URL di accesso, avvio e arresto via stdin. Non apre finestre, non usa Discord e non scrive nel registro di Windows.

Lascia `Khuzoe Chronicle.exe` accanto a `server.mjs`. Aprilo per avviare il server locale e la finestra di Edge. Se Edge non è disponibile, Chronicle usa il browser predefinito. Il secondo avvio richiede un’altra finestra allo stesso server.

Chiudere la finestra lascia il bot in esecuzione. Fai doppio clic sull’icona di Zoe accanto all’orologio per riaprirla. Con il tasto destro scegli **Arresta ed esci** per chiedere al server di chiudere la registrazione e attendere il salvataggio prima dell’uscita. Dopo un arresto imprevisto scegli **Riavvia Chronicle** e controlla le registrazioni da recuperare.

**Avvia con Windows** è disattivato inizialmente. Se lo selezioni, al prossimo accesso Chronicle parte nell’area di notifica senza aprire la finestra. Per disattivarlo deseleziona la stessa voce prima di rimuovere o spostare il programma. La preferenza riguarda solo l’utente Windows corrente.
