# Poker-Tracker

Persönliche Poker-Tracking-App. Läuft vollständig eigenständig in diesem Add-on – mit eigener
Datenbank, eigenem Datenordner und eigenem Tailscale-Knoten. Home Assistant wird nicht verändert.

## Erster Start

1. Add-on starten und das **Protokoll** öffnen.
2. Tailscale: Den angezeigten Anmeldelink (`https://login.tailscale.com/a/…`) im Browser öffnen und
   den Knoten deinem Tailnet hinzufügen. Danach erscheint im Protokoll die Adresse
   `https://poker.<dein-tailnet>.ts.net`.
3. Diese Adresse öffnen. Den **Einrichtungscode** (Zeile `Einrichtungscode = XXXX-XXXX`) aus dem
   Protokoll eingeben und Benutzername + Passwort festlegen.

Voraussetzung im Tailscale-Admin (DNS-Einstellungen): **MagicDNS** und **HTTPS Certificates** aktiviert.
Empfehlung: für den Knoten `poker` unter „Machines“ die **Key expiry** deaktivieren.

## Optionen

| Option               | Bedeutung                                            |
| -------------------- | ---------------------------------------------------- |
| `timezone`           | Zeitzone für Auswertungen (Standard `Europe/Berlin`) |
| `tailscale_enabled`  | Eigenen Tailscale-Knoten starten (empfohlen)         |
| `tailscale_hostname` | Name im Tailnet (Standard `poker`)                   |
| `log_level`          | `debug` protokolliert zusätzlich jede Anfrage        |

## Zugriff im Heimnetz ohne Tailscale (optional)

Im Reiter **Netzwerk** beim Container-Port `8080/tcp` einen freien Host-Port eintragen (z. B. `8765`).
Danach ist die App unter `http://<IP-des-Pi>:8765` erreichbar – auch ohne Internet.
Über HTTP lässt sich die App nicht als PWA installieren; dafür die Tailscale-Adresse verwenden.

## Passwort vergessen

Im Konfigurationsordner des Add-ons eine leere Datei `reset-password` anlegen und das Add-on neu starten.
Der Ordner ist über die Samba-Freigabe `addon_configs` bzw. im Terminal-/SSH-Add-on unter
`/addon_configs/` erreichbar (Unterordner endet auf `poker_tracker`):

```
touch /addon_configs/local_poker_tracker/reset-password
```

Danach steht im Protokoll ein neuer Einrichtungscode, mit dem ein neues Passwort gesetzt wird.

## Daten und Backups

Alle Daten liegen im Add-on-Datenordner (`/data` im Container): Datenbank, Originaldateien der Importe und die
täglichen, geprüften Backups (30 Tage). Backups verwalten, wiederherstellen und herunterladen: in der App unter
_Einstellungen → Backup & Wiederherstellung_. Vor jeder Wiederherstellung sichert die App automatisch den aktuellen
Stand. Home-Assistant-Backups enthalten das Add-on zusätzlich inklusive eines konsistenten Datenbank-Snapshots.

**Notfall-Wiederherstellung:** Backup-Datei (`pokertracker-backup-….tar.gz`) in den Ordner `restore` im
Konfigurationsordner des Add-ons legen (Samba `addon_configs`, Unterordner endet auf `poker_tracker`) und das Add-on
neu starten. Die Datei wird geprüft, eingespielt und danach umbenannt (`….erledigt-…` bzw. `….fehler-…` mit
Begründung in einer `.txt`).

Ausführliche Anleitung: `docs/installation.md` im Repository.
