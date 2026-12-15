# Import: Vorlagen und Regeln

Der Poker-Tracker importiert **ausschließlich eigene, dokumentierte Vorlagen** (CSV oder XLSX). Formate von
Pokerplattformen werden erst unterstützt, wenn echte Beispieldateien vorliegen und geprüft wurden (bwin: Meilenstein
M16). Andere Dateien – z. B. Hand-Historien – werden **unverändert gespeichert** und erscheinen als
„nur gespeichert“; es wird nichts daraus geraten oder erfunden.

Die Vorlagen gibt es in der App unter _Einstellungen → Import → Vorlagen_ (CSV mit Beispielzeilen).

## Allgemeine Regeln

| Thema       | Regel                                                                                                                                                                                                                                                                   |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dateiformat | CSV (Trennzeichen `;`, `,` oder Tab, automatisch erkannt; UTF-8, UTF-16 oder Windows-1252) oder XLSX (erstes Tabellenblatt)                                                                                                                                             |
| Kopfzeile   | Erste Zeile enthält die Spaltennamen. Groß-/Kleinschreibung, Umlaute (ae/ä) und Leerzeichen sind egal. Reihenfolge beliebig, unbekannte Spalten werden ignoriert. Die Vorlage wird an den Pflichtspalten erkannt.                                                       |
| Beträge     | Euro mit Komma: `12,50` (auch `12.50`, `1.234,56`, `12,50 €`)                                                                                                                                                                                                           |
| Datum       | `TT.MM.JJJJ`, optional mit Uhrzeit `TT.MM.JJJJ HH:MM`; auch `JJJJ-MM-TT`                                                                                                                                                                                                |
| Start/Ende  | `HH:MM` (am Datum der Zeile) oder `TT.MM.JJJJ HH:MM`. Liegt das Ende vor dem Start, ist der Folgetag gemeint (Session über Mitternacht).                                                                                                                                |
| Konto       | Name eines vorhandenen Kontos (_Bankroll_). Unbekannte Konten werden **nicht** automatisch angelegt → Fehlerzeile.                                                                                                                                                      |
| Plattform   | Name einer vorhandenen Plattform; leer = Plattform des Kontos                                                                                                                                                                                                           |
| Variante    | `NLH` (Standard) oder `PLO`                                                                                                                                                                                                                                             |
| Session     | Einträge desselben Datums landen in derselben Session (Pokerabend).                                                                                                                                                                                                     |
| **ID**      | Optional, aber empfohlen: eindeutige Kennung je Zeile (z. B. `C-2026-0001`). Mit ID wird eine geänderte Zeile beim erneuten Import als **Aktualisierung** erkannt. Ohne ID wird die Zeile über ihren Inhalt erkannt – eine geänderte Zeile gilt dann als neuer Eintrag. |

## Vorlage „Cashgames“

Pflicht: **Datum, Konto, Small Blind, Big Blind**

| Spalte                   | Bedeutung                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| Plattform, Variante      | siehe oben                                                                                           |
| Buy-in                   | Gesamter Einsatz am Tisch (inkl. Nachkäufe)                                                          |
| Cashout                  | Betrag beim Verlassen des Tisches. **Leer = Session unvollständig** → es wird kein Ergebnis gebucht. |
| Start, Ende, Dauer (Min) | Zeiten; Dauer nur, wenn Start/Ende fehlen                                                            |
| Hände, Tischgröße        | für BB/100 bzw. Filter                                                                               |
| Gebühr                   | separat bezahlte Gebühr (Time Charge, Sitzgebühr) – wird als eigene Rake/Gebühr-Buchung erfasst      |
| Rake                     | im Ergebnis bereits enthaltener Rake (nur Auswertung, keine zusätzliche Buchung)                     |
| Notiz, ID                |                                                                                                      |

## Vorlage „Turniere“

Pflicht: **Datum, Konto, Format, Name, Buy-in**

| Spalte                                                | Bedeutung                                                                                          |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Format                                                | `MTT`, `SNG` oder `SPIN`                                                                           |
| Buy-in, Gebühr                                        | Preisgeldanteil und Gebühr getrennt (z. B. 10,00 + 1,00)                                           |
| Re-Entries                                            | Anzahl zusätzlicher Einstiege (je Einstieg Buy-in + Gebühr)                                        |
| Status                                                | `beendet` (Standard), `läuft`, `angemeldet`, `storniert`. Nur beendete Turniere zählen in ROI/ITM. |
| Platz, Teilnehmer, Preisgeld, Bounties, Multiplikator | nur bei `beendet`; Preisgeld = Auszahlung ohne Bounties                                            |
| Start, Ende, Dauer (Min), Notiz, ID                   |                                                                                                    |

## Vorlage „Buchungen“

Pflicht: **Datum, Konto, Art, Betrag**

| Art                         | Wirkung                                                             |
| --------------------------- | ------------------------------------------------------------------- |
| `Einzahlung` / `Auszahlung` | Cashflow – **niemals** Pokergewinn oder -verlust                    |
| `Bonus` / `Rakeback`        | Bonus (getrennt vom Pokerergebnis ausgewiesen)                      |
| `Rake` / `Gebühr`           | Gebühr, verringert den Kontostand                                   |
| `Korrektur`                 | einziger Typ mit Vorzeichen (`-0,50`); Spalte **Grund** ist Pflicht |

Betrag positiv angeben (außer Korrektur) – das Vorzeichen ergibt sich aus der Art. Transfers zwischen eigenen
Konten bitte in der App erfassen (_Bankroll → Transfer_), nicht per Import.

## Was beim Import passiert

1. Die Datei wird **unverändert** gespeichert (schreibgeschützt, Prüfsumme SHA-256). Sie lässt sich jederzeit unter
   _Import → Dateien_ herunterladen.
2. **Dieselbe Datei** (gleiche Prüfsumme) wird erkannt und nicht erneut verarbeitet.
3. Jede Zeile wird einzeln geprüft und übernommen. Fehlerhafte Zeilen landen mit Zeilennummer und Grund in
   _Import → Fehler_; die übrigen Zeilen werden trotzdem übernommen („teilweise importiert“).
4. Nach einer Korrektur (z. B. fehlendes Konto angelegt) genügt _Dateien → Erneut verarbeiten_. Bereits übernommene
   Zeilen bleiben unverändert, es entstehen keine Doppelungen.
5. Importierte Einträge lassen sich in der App normal bearbeiten. Sie sind danach als „manuell bearbeitet“ markiert.
6. Würde ein späterer Import einen **manuell bearbeiteten** Eintrag ändern, wird **nichts überschrieben**: Es entsteht
   ein Konflikt unter _Import → Konflikte_ mit Gegenüberstellung „Aktuell“/„Import“. Du entscheidest:
   _Manuell behalten_ oder _Import übernehmen_.
7. In der App **gelöschte** importierte Einträge werden bei einem erneuten Import nicht wiederhergestellt.
8. Importierte Buchungen werden nicht gelöscht, sondern bei Bedarf über eine Korrekturbuchung ausgeglichen
   (nachvollziehbares Kontobuch).

## Windows-Agent

Der Agent lädt Dateien aus überwachten Ordnern automatisch über denselben Weg hoch. Es gelten dieselben Regeln;
in der Dateiliste steht als Kanal „Windows-Agent“ und der Pfad auf dem PC.
