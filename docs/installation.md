# Installation auf dem Raspberry Pi (Probelauf, Version 0.1)

Diese Anleitung gilt für den **Deployment-Probelauf (Meilenstein M2)**: Das Add-on enthält Login, Einstellungen
und die leere Oberfläche aller Bereiche. Ziel ist, die Plattform zu prüfen, bevor die Fachfunktionen kommen.
Die vollständige Betriebsanleitung (Backup, Restore, Updates, Fehlerdiagnose) folgt in Meilenstein M17.

Home Assistant und Life-OS werden dabei nicht verändert. Das Add-on läuft in einem eigenen Container mit eigenem
Datenordner und eigenem Tailscale-Knoten – auch neben dem bereits installierten Tailscale-Add-on.

## 0. Voraussetzungen prüfen (einmalig, 2 Minuten)

1. **Architektur:** Home Assistant → *Einstellungen → System → Reparaturen → ⋮ (oben rechts) → Systeminformationen*.
   Unter „Home Assistant Supervisor“ muss bei **Architektur** `aarch64` stehen.
   Steht dort `armv7`, bitte melden – dann zeigt der Add-on-Store das Add-on als „nicht verfügbar“ an.
2. **Samba-Freigabe:** Das Samba-Add-on (oder das Terminal-/SSH-Add-on) ist installiert. Laut deiner Antwort ist das
   für Life-OS bereits so eingerichtet.
3. **Tailscale-Admin** (<https://login.tailscale.com/admin/dns>): **MagicDNS** und **HTTPS Certificates** aktiviert.
   Falls dein bestehendes Tailscale-Add-on bereits HTTPS nutzt, ist das schon der Fall.

## 1. Add-on-Paket besorgen

Variante A – aus GitHub (empfohlen):

1. Im Repository auf **Actions** → letzter erfolgreicher Lauf von „CI“ auf dem Entwicklungs-Branch.
2. Unten bei *Artifacts* **poker_tracker-addon** herunterladen und entpacken. Darin liegt der Ordner `poker_tracker`.

Variante B – selbst bauen (Node.js 24 auf dem PC):

```
npm ci
npm run build:addon
```

Ergebnis: `dist-addon/poker_tracker/`.

## 2. Auf den Pi kopieren

1. Im Windows-Explorer `\\<IP-des-Pi>\addons` öffnen (Samba-Freigabe).
2. Den Ordner **`poker_tracker`** dort hineinkopieren, sodass `\\<IP>\addons\poker_tracker\config.yaml` existiert.

## 3. Installieren und starten

1. Home Assistant → *Einstellungen → Add-ons → Add-on-Store*.
2. Oben rechts **⋮ → Nach Updates suchen**. Unter **Lokale Add-ons** erscheint **Poker-Tracker**.
3. Öffnen → **Installieren**. Der Pi baut das Image (lädt das Node-Image und die Abhängigkeiten, nichts wird
   kompiliert; beim ersten Mal einige Minuten).
4. Reiter **Info**: „Watchdog“ einschalten, „Beim Start ausführen“ ist bereits aktiv. **Starten**.

## 4. Tailscale verbinden (einmalig)

1. Reiter **Protokoll** öffnen. Dort steht nach einigen Sekunden:
   `To authenticate, visit: https://login.tailscale.com/a/…`
2. Den Link öffnen und den neuen Knoten **poker** deinem Tailnet hinzufügen.
3. Im Tailscale-Admin unter *Machines* beim Knoten **poker** → ⋯ → **Disable key expiry**.
4. Im Protokoll erscheint: `Poker-Tracker erreichbar unter: https://poker.<dein-tailnet>.ts.net`

Der Knoten ist vollständig getrennt von deinem vorhandenen Tailscale-Add-on (eigene Identität, eigener Zustand im
Add-on-Datenordner). Beide laufen problemlos nebeneinander.

## 5. Ersteinrichtung

1. Die Adresse aus Schritt 4 im Browser öffnen.
2. Im Protokoll die Zeile `Einrichtungscode = XXXX-XXXX` suchen und den Code eingeben.
3. Benutzername und Passwort (mindestens 12 Zeichen) festlegen → du landest im Dashboard.

## 6. Als App installieren (PWA)

- **Android/Chrome:** Menü ⋮ → *App installieren*.
- **iPhone/Safari:** Teilen-Symbol → *Zum Home-Bildschirm*.
- **Windows/Chrome oder Edge:** Symbol „App installieren“ rechts in der Adressleiste.

Das funktioniert nur über die `https://…ts.net`-Adresse.

## 7. Optional: Zugriff im Heimnetz ohne Tailscale

1. Add-on → Reiter **Konfiguration** → Abschnitt **Netzwerk**: beim Eintrag `8080/tcp` einen freien Port eintragen,
   z. B. `8765` → Speichern → Add-on neu starten.
2. Erreichbar unter `http://<IP-des-Pi>:8765` – auch ohne Internet. (Über HTTP keine PWA-Installation; die Daten sind
   identisch, es ist nur ein anderer Zugangsweg.)
3. Unter *Einstellungen → System* zeigt die App, ob die aktuelle Verbindung über HTTPS (Tailscale) oder HTTP (LAN)
   läuft.

## 8. Rückmeldung für den Probelauf

Bitte prüfen und kurz zurückmelden:

| # | Prüfpunkt | Ergebnis |
|---|---|---|
| 1 | Architektur ist `aarch64` | |
| 2 | Add-on lässt sich installieren und starten | |
| 3 | Tailscale-Link erscheint, Knoten `poker` ist im Tailnet | |
| 4 | `https://poker.…ts.net` öffnet die Einrichtung mit gültigem Zertifikat (Schloss-Symbol) | |
| 5 | Einrichtung und Login funktionieren, auch auf dem Smartphone | |
| 6 | Nach **Neu starten** des Add-ons ist man weiterhin angemeldet (Daten bleiben erhalten) | |
| 7 | PWA lässt sich auf dem Smartphone installieren | |
| 8 | Optional: LAN-Port funktioniert | |
| 9 | RAM-Verbrauch des Add-ons (Reiter Info, unten) | |
| 10 | HA-Backup (*Einstellungen → System → Backups*) mit dem Add-on läuft ohne Fehler | |
| 11 | Home Assistant und Life-OS laufen unverändert weiter | |

Falls etwas nicht klappt: die letzten ~30 Zeilen aus dem Reiter **Protokoll** schicken (enthält keine Passwörter;
den Einrichtungscode kannst du schwärzen).

## Stoppen, Neustarten, Entfernen

- Stoppen/Starten/Neu starten: Add-on-Seite → Buttons.
- Entfernen: Add-on-Seite → **Deinstallieren**. Achtung: Dabei löscht Home Assistant den Datenordner des Add-ons.
  Den Tailscale-Knoten `poker` danach im Tailscale-Admin entfernen.

## Passwort vergessen

Über die Samba-Freigabe **addon_configs** im Unterordner des Poker-Trackers (Name endet auf `poker_tracker`) eine
leere Datei `reset-password` anlegen und das Add-on neu starten. Im Protokoll erscheint ein Einrichtungscode, mit dem
ein neues Passwort gesetzt wird. Alle Geräte werden dabei abgemeldet, die Datei wird automatisch gelöscht.

## Update auf eine neue Version

Neuen `poker_tracker`-Ordner über den alten kopieren → Add-on-Store → ⋮ → *Nach Updates suchen* → im Add-on
**Aktualisieren**. Vor jeder Datenbankmigration erstellt die App automatisch eine Sicherung unter `backups/`.
