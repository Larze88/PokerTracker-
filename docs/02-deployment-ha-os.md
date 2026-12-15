# 2. Betrieb auf Raspberry Pi 4 mit Home Assistant OS

## 2.1 Was Home Assistant OS zulässt – und was nicht

| Möglichkeit                                                                              | Bewertung                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Beliebige Docker-Container direkt auf dem Host (`docker run`, Portainer, docker-compose) | **Nicht unterstützt.** HA OS hat kein offenes Docker für Benutzer. Der Weg dorthin (SSH-Add-on ohne Schutzmodus, Docker-Socket) umgeht den Supervisor; der Supervisor kennt solche Container nicht, sichert, startet und aktualisiert sie nicht und kann das System als „nicht unterstützt“ markieren. **Scheidet aus.** |
| Node.js direkt im Host-OS installieren                                                   | **Nicht möglich/sinnvoll.** Das Root-Dateisystem von HA OS ist schreibgeschützt und wird bei OS-Updates ersetzt.                                                                                                                                                                                                         |
| Node.js in einem bestehenden Add-on (z. B. SSH/Terminal) laufen lassen                   | Technisch machbar, aber nicht persistent, nicht überwacht und vermischt Zuständigkeiten. **Scheidet aus.**                                                                                                                                                                                                               |
| **Eigenes Home-Assistant-Add-on**                                                        | **Der offiziell vorgesehene Weg**, eigene Dienste auf HA OS zu betreiben. Ein Add-on ist ein vom Supervisor verwalteter Docker-Container mit eigenem persistenten `/data`-Volume, eigener Konfiguration, Autostart, Watchdog, Logansicht und Update-Mechanismus.                                                         |

**Entscheidung: Die Poker-App wird als eigenes, lokales Home-Assistant-Add-on „Poker-Tracker“ betrieben** (wie Life-OS).

Umgesetzt in `addon/poker_tracker/`; Installationsschritte in [installation.md](installation.md).

Warum das die Unabhängigkeitsanforderung erfüllt:

- Eigener Container, eigenes Image, eigener Prozessraum, eigenes `/data`-Volume.
- Kein Zugriff auf die Home-Assistant-API (`homeassistant_api: false`, `hassio_api: false`), keine gemeinsam gemappten Ordner.
- Start, Stopp, Neustart, Update und Deinstallation erfolgen ausschließlich für dieses Add-on in _Einstellungen → Add-ons → Poker-Tracker_. Home Assistant selbst und Life-OS bleiben unberührt.
- Das Installieren eines Add-ons ist eine reguläre, unterstützte Funktion – es wird **nichts** an der HA-Konfiguration (`configuration.yaml`, Integrationen, Automationen) geändert.

## 2.2 Add-on-Aufbau

### `config.yaml` (Entwurf – maßgeblich ist inzwischen [`addon/poker_tracker/config.yaml`](../addon/poker_tracker/config.yaml))

```yaml
name: Poker-Tracker
description: Persönliches Poker-Tracking (eigenständig, unabhängig von Home Assistant)
version: '0.1.0'
slug: poker_tracker
arch:
  - aarch64 # Pi 4 mit 64-Bit-HA-OS (bitte bestätigen, siehe offene Fragen)
startup: application
boot: auto
init: false # eigenes Init (tini) im Image
# Watchdog: Schalter „Watchdog“ in der Add-on-Oberfläche aktivieren → Neustart bei Absturz.
# Ein Health-URL-Watchdog setzt einen gemappten Port voraus und wird erst geprüft, wenn klar ist,
# ob der LAN-Port aktiviert wird.
homeassistant_api: false
hassio_api: false
ingress: false # bewusst kein HA-Ingress → keine Kopplung an HA-Login/Oberfläche
ports:
  8080/tcp: null # optionaler LAN-Zugriff, standardmäßig AUS (siehe 2.5)
ports_description:
  8080/tcp: 'Optional: direkter LAN-Zugriff ohne Tailscale (HTTP)'
backup: hot
backup_pre: /usr/local/bin/poker-snapshot # konsistenter DB-Snapshot für HA-Backups
backup_exclude:
  - 'db/poker.db-wal'
  - 'db/poker.db-shm'
  - 'backups/*' # eigene App-Backups nicht doppelt in HA-Backups
options:
  timezone: 'Europe/Berlin'
  tailscale_hostname: 'poker'
  log_level: 'info'
schema:
  timezone: str
  tailscale_hostname: 'match(^[a-z0-9-]{1,63}$)'
  log_level: 'list(debug|info|warn|error)'
```

Bewusst **keine** Passwörter, Tokens oder Auth-Keys in `options` – diese würden im Klartext in `/data/options.json` und in HA-Backups landen.

### Persistente Daten im Container (`/data`)

```
/data
├── options.json            # vom Supervisor geschrieben (nur unkritische Optionen)
├── db/
│   ├── poker.db            # SQLite (WAL-Modus)
│   └── snapshot/poker.db   # konsistente Kopie für HA-Backups (backup_pre)
├── files/                  # Originaldateien, inhaltsadressiert: files/ab/abcd…ef.txt (chmod 0444)
├── backups/                # tägliche App-Backups (30 Tage)
├── secrets/
│   ├── secrets.db          # OneDrive-Refresh-Token, Cookie-Signaturschlüssel (nie im App-Backup)
│   └── master.key          # Schlüssel zur Verschlüsselung von secrets.db-Inhalten (AES-256-GCM)
├── tailscale/              # Zustand des eigenen Tailnet-Knotens
└── logs/                   # rotierende App-Logs (zusätzlich zur HA-Logansicht)
```

### Image-Aufbau und Auslieferung

Der Pi soll **nichts kompilieren** (kein TypeScript-, Vite- oder C++-Build auf dem Pi):

1. GitHub Actions baut Frontend und Backend (`dist/`) und installiert die Produktionsabhängigkeiten für `linux/arm64` **musl** (Docker Buildx/QEMU), inkl. der nativen Module `better-sqlite3` und `@node-rs/argon2`.
2. Ergebnis ist ein fertiger Add-on-Ordner `poker_tracker/` (als ZIP-Release-Artefakt).
3. Das Dockerfile auf dem Pi besteht nur aus `FROM node:24-alpine`, Installation von `tailscale` + `tini` und `COPY` der fertigen Artefakte → Build auf dem Pi dauert Sekunden bis ca. 1–2 Minuten (Download des Basis-Images beim ersten Mal).

**Installationsweg (Variante A, empfohlen für den Start): Lokales Add-on**

1. Ordner `poker_tracker/` über die Samba-Freigabe `addons` (oder per SSH-/Terminal-Add-on) nach `/addons/poker_tracker/` kopieren.
2. _Einstellungen → Add-ons → Add-on-Store → ⋮ → Nach Updates suchen_ → „Poker-Tracker“ erscheint unter **Lokale Add-ons**.
3. Installieren → Starten → Log ansehen (Tailscale-Anmeldelink, siehe 2.4).

Update: neuen Ordner kopieren (höhere `version`), im Add-on auf _Aktualisieren/Neu erstellen_ klicken. Die Datenbank wird beim Start automatisch migriert – **vorher** erstellt die App selbstständig ein Backup (`trigger = 'pre_migration'`).

**Variante B (später möglich):** GitHub-Repository als Add-on-Repository + vorgebautes Image in der GitHub Container Registry. Bequemere Updates direkt in der HA-Oberfläche, setzt aber voraus, dass Repository und Image für den Supervisor erreichbar sind (öffentlich oder mit hinterlegten Registry-Zugangsdaten). → offene Frage.

## 2.3 Prozesse im Container

```
tini (PID 1)
└── start.sh
    ├── tailscaled --tun=userspace-networking --statedir=/data/tailscale --socket=/run/tailscale.sock
    ├── tailscale serve --bg --https=443 http://127.0.0.1:8080     (idempotent)
    └── node /app/server/main.js     (lauscht auf 127.0.0.1:8080, bzw. 0.0.0.0 wenn LAN-Port aktiviert)
```

- Beendet sich ein Prozess unerwartet, beendet sich der Container → der Supervisor-Watchdog startet ihn neu.
- `SIGTERM` (Stopp/Update): Node schließt den HTTP-Server, wartet auf laufende Importe/Backups (max. 20 s), führt einen WAL-Checkpoint aus und schließt die DB sauber.

## 2.4 Tailscale und HTTPS

**Anforderung: eigener Tailscale-Zugang.** Auf dem Pi läuft bereits ein Tailscale-Add-on; das bleibt unverändert. Umsetzung: Das Add-on bringt **seinen eigenen Tailnet-Knoten** mit (Hostname z. B. `poker`), unabhängig von einem eventuell bereits installierten Tailscale-Add-on für Home Assistant oder Life-OS.

- **Userspace-Networking:** benötigt weder `NET_ADMIN` noch `/dev/net/tun` noch `host_network` → kein Eingriff in das Netzwerk von HA OS, keine Konflikte mit einem anderen Tailscale auf dem Host.
- **Anmeldung:** Beim ersten Start schreibt das Add-on einen Anmeldelink ins Log. Einmal im Browser bestätigen, danach liegt der Knotenschlüssel in `/data/tailscale`. Es wird **kein Auth-Key in einer Konfigurationsdatei** gespeichert. Empfehlung: im Tailscale-Admin für diesen Knoten „Key expiry deaktivieren“.
- **HTTPS:** `tailscale serve` terminiert TLS mit einem automatisch ausgestellten und erneuerten Let's-Encrypt-Zertifikat für `poker.<tailnet>.ts.net`. Voraussetzung im Tailscale-Admin: **MagicDNS** und **HTTPS-Zertifikate** aktiviert.
- **Erreichbarkeit:** ausschließlich im eigenen Tailnet. Kein Funnel, keine Portfreigabe im Router.
- **Optional:** Tailscale-ACL, die den Knoten `poker` nur für eigene Geräte freigibt.

Ergebnis: `https://poker.<tailnet>.ts.net` funktioniert auf PC und Smartphone; HTTPS ist Voraussetzung für die PWA-Installation und für `Secure`-Cookies.

## 2.5 Betrieb ohne Internet / im LAN

Tailscale funktioniert zwischen Geräten im selben LAN direkt (Peer-to-Peer), benötigt aber für Anmeldung, Schlüsselerneuerung und DNS die Koordinationsserver. Bei längerem Internetausfall ist Zugriff über Tailscale daher nicht garantiert.

Lösung (entschieden): optionaler LAN-Port – Container-Port `8080`, Host-Port frei wählbar im Reiter „Netzwerk“ (standardmäßig aus). Die App erkennt automatisch, ob eine Anfrage über Tailscale (HTTPS, Loopback von `tailscale serve`) oder über das LAN (HTTP) kommt, und setzt Cookies entsprechend.

- Zugriff dann über `http://<pi-ip>:8080` – funktioniert ohne Internet.
- Einschränkung: ohne HTTPS keine PWA-Installation über diese Adresse und Cookies ohne `Secure`-Flag (die App erkennt das und setzt Cookie-Attribute passend). Die Daten sind identisch, nur der Zugangsweg ist ein anderer.
- Alternative (später): selbstsigniertes Zertifikat für den LAN-Port.

## 2.6 Zusammenspiel mit HA-Backups

Der Supervisor nimmt `/data` des Add-ons automatisch in HA-Backups auf. Damit eine laufende SQLite-Datei nicht inkonsistent gesichert wird:

- `backup_pre` erzeugt per SQLite-Online-Backup-API `db/snapshot/poker.db`.
- WAL/SHM-Dateien und das App-eigene Backup-Verzeichnis sind ausgeschlossen.
- Wiederherstellung aus einem HA-Backup ist damit ein zusätzlicher Notfallweg. **Der primäre Backup-/Restore-Weg ist das App-eigene System** (siehe [06-backup-onedrive.md](06-backup-onedrive.md)), weil es unabhängig von HA funktioniert.

## 2.7 Speicher und Performance

- **Hardware (bestätigt):** Raspberry Pi 4 mit 4 GB RAM – ausreichend Reserve neben HA und Life-OS.
- **Speichermedium:** Läuft HA OS von einer SD-Karte, ist das für SQLite mit WAL im Alltag ausreichend, aber Schreiblast (Importe, tägliche Backups) verkürzt die Lebensdauer. Eine SSD per USB 3 ist deutlich robuster und schneller. → offene Frage.
- **Speicherbedarf Phase 1:** DB < 100 MB, Originaldateien je nach Handhistorien-Volumen (Text, ~1–3 KB/Hand). 30 komprimierte Backups ≈ 30 × (DB + Dateien) × ~0,25.
- **Backup-Optimierung bei großem Datenbestand (Phase 2):** Originaldateien sind unveränderlich → die Backups können sie später inkrementell behandeln (nur neue Dateien je Backup + wöchentliches Vollbackup). In Phase 1 werden vollständige Backups erstellt, solange die Größe es zulässt (Schwellwert konfigurierbar, Warnung bei Überschreitung).
- **SQLite-Einstellungen:** `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`, `cache_size` moderat (z. B. 32 MB). Periodischer `wal_checkpoint(TRUNCATE)` und wöchentliches `ANALYZE`/`PRAGMA optimize`.

## 2.8 Prüfliste vor der Implementierung (auf dem echten System)

Diese Punkte kann ich nicht aus der Ferne prüfen; sie werden in Schritt 2 mit einem minimalen „Hello-World“-Add-on verifiziert, **bevor** Fachlogik gebaut wird:

1. HA-OS-Architektur ist `aarch64` (_Einstellungen → System → Reparaturen → ⋮ → Systeminformationen_, Feld „Architektur“).
2. Lokales Add-on lässt sich bauen und starten; `/data` bleibt über Neustart/Update erhalten.
3. `tailscaled` im Userspace-Modus läuft, Knoten erscheint im Tailnet, `tailscale serve` liefert gültiges HTTPS.
4. Kein Konflikt mit evtl. vorhandenem HA-Tailscale-Add-on oder Life-OS (Ports, Hostnamen).
5. Speicherverbrauch des Add-ons im Leerlauf (HA zeigt CPU/RAM je Add-on).
6. HA-Backup inklusive Add-on erstellen und `backup_pre` prüfen.
