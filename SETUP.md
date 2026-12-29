# HugoWager auf Cloudflare Pages

## Dateien ins leere GitHub-Repository kopieren

Den gesamten Inhalt des Ordners `outputs` in den Hauptordner des geklonten Repositorys kopieren. Danach muss die Struktur so aussehen:

```text
functions/            Pages-Backend-Routen
migrations/           D1-Datenbankschema
public/               Website-Dateien
  index.html
  hugosmp-logo.webp
  mcicons/*.png
wrangler.toml
```

`.dev.vars.example` ist nur eine lokale Vorlage. `.dev.vars`, `.env` und echte Schlüssel gehören nicht zu GitHub.

## Cloudflare Pages-Projekt

1. Erst mindestens einen Commit auf den GitHub-Branch `main` pushen.
2. Cloudflare öffnen: **Workers & Pages → Create application → Pages → Import an existing Git repository**.
3. GitHub verbinden und das Repository auswählen.
4. Build-Einstellungen: Framework `None`, Build command leer, Build output directory `public`, Root directory leer lassen.
5. Deploy starten.

Die Datei `functions/` liegt im Repository-Hauptordner, parallel zu `public/`. Git-Integration wird für Pages Functions benötigt.

## D1 einrichten

1. Im Cloudflare-Dashboard unter **Storage & databases → D1 SQL Database** eine Datenbank anlegen.
2. In der D1-Konsole der Reihe nach `migrations/0001_init.sql`, `migrations/0002_wager_chat.sql`, `migrations/0003_tickets_and_staff.sql` und `migrations/0004_moderator_settlement.sql` ausführen.
3. Beim Pages-Projekt unter **Settings → Bindings → Add → D1 database** die Datenbank mit dem Variablennamen `WAGER_DB` verbinden.
4. Nach dem Ändern der Bindings erneut deployen.

## HugoSMP-Testzugang eintragen

In **Pages → Settings → Variables and Secrets** für Production eintragen:

- Variablen: `HUGO_MODE=test`, `HUGO_CLIENT_ID`, `HUGO_REDIRECT_URI` und `HUGO_RETURN_URL`.
- Verschlüsselte Secrets: `HUGO_CLIENT_SECRET`, `HUGO_API_TOKEN` und `SESSION_SECRET`.
- `HUGO_REDIRECT_URI` muss exakt `https://DEIN-PROJEKT.pages.dev/auth/callback` lauten.
- `HUGO_RETURN_URL` muss exakt `https://DEIN-PROJEKT.pages.dev/pay/return` lauten.
- Für `SESSION_SECRET` eine lange zufällige Zeichenfolge erzeugen, etwa mit `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.

Diese URLs vorher im HugoSMP-Konto registrieren. Die App braucht einen HugoAuth-Testclient und einen HugoPay-Testschlüssel. Für echte Wagers muss HugoSMP das Projekt samt Regeln freigeben; danach `HUGO_MODE=live` und ausschließlich Live-Zugangsdaten setzen. Die Websitebetreiber-Accounts können laut HugoSMP nicht auf der eigenen Website bezahlen oder Geld erhalten.

## Wager-Chat

Der private Chat erscheint für die beiden Teilnehmer, sobald beide HugoPay-Zahlungen bestätigt sind. Er nutzt dieselbe `WAGER_DB`-Bindung. Wenn deine D1-Datenbank schon eingerichtet ist, führe dort zusätzlich `migrations/0002_wager_chat.sql` aus.

## Support-Tickets und Moderation

Wenn ein Wager streitig wird, erstellt die Website automatisch ein Ticket mit den beiden Spielern als Teilnehmern. Owner und Moderatoren sehen neue Nachrichten als ungelesene Tickets im Seitenkopf. Der Owner `SirRichardTHC` kann im Ticketbereich Moderatoren anhand ihres HugoAuth-Spielernamens hinzufügen oder entfernen. Ein neu hinzugefügter Moderator muss sich einmal anmelden, damit das HugoAuth-Konto fest verknüpft wird. Owner und Moderatoren können im zugehörigen Streitfall-Ticket einen Gewinner bestimmen. Die Website sperrt das Wager gegen parallele Entscheidungen und lässt HugoPay den Pot an den gewählten Gewinner auszahlen.

Wenn deine D1-Datenbank schon eingerichtet ist, führe zusätzlich `migrations/0003_tickets_and_staff.sql` und `migrations/0004_moderator_settlement.sql` aus, falls diese Migrationen noch fehlen.

## Lokal mit Wrangler

Node.js und npm installieren. Dann im Repository-Hauptordner:

```powershell
Copy-Item .dev.vars.example .dev.vars
npx wrangler pages dev public --d1 WAGER_DB=DEINE_D1_DATABASE_ID
```

Die echten Testwerte nur lokal in `.dev.vars` eintragen. Das D1-Schema lokal ebenfalls anwenden, bevor du Wagers testest. Beim ersten Cloudflare-Deploy zuerst die D1-Bindung und HugoSMP-Testwerte eintragen.

Offizielle Dokumentation: [HugoSMP Website- und API-Doku](https://www.hugosmp.net/websites/docs/), [Cloudflare Pages Functions](https://developers.cloudflare.com/pages/functions/), [Bindings und Secrets](https://developers.cloudflare.com/pages/functions/bindings/).

HugoSMP verlangt für Websitebetreiber unter 18 Jahren die Zustimmung der Eltern.
