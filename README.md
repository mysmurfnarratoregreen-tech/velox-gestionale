# VELOX SICUREZZA S.R.L. — progetto Render

Questo progetto pubblica il gestionale VELOX e aggiunge un server con database PostgreSQL per ricevere le risposte SÌ/NO degli steward.

## Cosa fa
- Pubblica il gestionale come sito HTTPS.
- I link di convocazione aprono la pagina di conferma sul sito.
- Quando lo steward preme SÌ o NO, la risposta viene inviata al server e salvata in PostgreSQL.
- Dal gestionale, nella sezione delle impostazioni notifiche, il pulsante **Visualizza risposte steward dal server** mostra le risposte. Per accedere serve la chiave `ADMIN_KEY` presente nelle variabili del servizio Render.
- `GET /health` è il controllo di stato.

## Pubblicazione su Render
1. Crea un repository GitHub (può essere privato).
2. Carica **tutti** i file e le cartelle di questo progetto nella radice del repository: `render.yaml`, `package.json`, `server.js` e `public/`.
3. In Render scegli **New → Blueprint** e collega il repository.
4. Controlla le risorse proposte e premi **Apply**.
5. Attendi che il Web Service sia Live. Render assegna un URL HTTPS del tipo `https://velox-sicurezza.onrender.com`.
6. Apri il sito HTTPS e fai una prova. Nel gestionale, se necessario, imposta l'indirizzo pubblico nella voce “Indirizzo pubblico del gestionale (URL) per i link steward”.

## Chiave amministratore
Render genera `ADMIN_KEY` automaticamente. Per leggerla: Render → servizio `velox-sicurezza` → Environment → `ADMIN_KEY` → Reveal. Non inviarla agli steward e non pubblicarla su GitHub. Quando il gestionale chiede la chiave per visualizzare le risposte, incollala lì.

## Attenzione al piano gratuito
Il Blueprint propone il piano gratuito per iniziare a testare. Il database PostgreSQL gratuito di Render è temporaneo (scadenza prevista dal piano) e non va usato come archivio definitivo di dati operativi. Prima dell'uso reale, passa a un piano database a pagamento e configura backup adeguati.

## Limiti attuali da conoscere
- Il resto dei dati del gestionale (operatori, clienti, appalti, turni ecc.) continua a essere salvato nel browser tramite `localStorage`: questa prima versione non sincronizza ancora tutto il gestionale tra computer diversi.
- Le risposte SÌ/NO sono invece salvate centralmente su PostgreSQL.
- WhatsApp non invia automaticamente: si apre la chat con testo già pronto e bisogna premere **Invia**.
- Un link di risposta può essere utilizzato una sola volta.

## Sviluppo locale
Richiede Node.js 20+ e PostgreSQL. Imposta `DATABASE_URL`, `ADMIN_KEY` e `NODE_ENV=production`, poi esegui `npm install` e `npm start`.
