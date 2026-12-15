# 4. Finanzkonzept: Cashflow, Bankroll und Pokergewinn

Dies ist das wichtigste fachliche Dokument. Jede Regel hier wird als automatisierter Test umgesetzt.

## 4.1 Die fünf Größen

| Größe                          | Definition                                                                                     | Quelle                                 |
| ------------------------------ | ---------------------------------------------------------------------------------------------- | -------------------------------------- |
| **Kontostand**                 | `Anfangsbestand + Σ alle Buchungen des Kontos` bis zum Stichtag                                | Ledger                                 |
| **Cashflow**                   | `Σ Einzahlungen + Σ Auszahlungen` (Auszahlungen negativ). Transfers zählen **nicht**.          | Ledger, `kind ∈ {deposit, withdrawal}` |
| **Brutto-Pokerergebnis**       | `Σ poker_result` = Ergebnis am Tisch bzw. Preisgeld+Bounties − Turniereinsätze (ohne Gebühren) | Ledger, `kind = poker_result`          |
| **Rake & Gebühren (belastet)** | `Σ rake + Σ tournament_fee + Σ other_fee` – nur Beträge, die **zusätzlich** vom Konto abgehen  | Ledger                                 |
| **Nettogewinn**                | `Brutto-Pokerergebnis + Rake & Gebühren (negativ)`                                             | abgeleitet                             |

Zusätzlich separat ausgewiesen, **nicht** im Nettogewinn:

| Größe                                         | Bedeutung                                                                                                      |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Boni / Rakeback** (`bonus`)                 | Plattformzahlungen ohne Spielbezug. Eigene Zeile „Boni“; optional in einer Kennzahl „Netto inkl. Boni“.        |
| **Korrekturen** (`correction`)                | Bringen den Kontostand mit der Realität in Einklang; niemals Pokergewinn. Eigene Zeile mit Begründungspflicht. |
| **Im Ergebnis enthaltener Rake** (informativ) | Siehe 4.4 – wird angezeigt, aber nie gebucht.                                                                  |

### Bilanzgleichung (Invariante, wird in jedem Test geprüft)

```
Kontostand(Ende) − Kontostand(Anfang)
  = Cashflow + Transfersaldo + Nettogewinn + Boni + Korrekturen

Für die Gesamtbankroll gilt Transfersaldo = 0, also:
Gesamtbankroll(Ende) − Gesamtbankroll(Anfang) = Cashflow + Nettogewinn + Boni + Korrekturen
```

## 4.2 Buchungsarten

| Art (`kind`)                            | Vorzeichen | Kontostand | Cashflow | Pokerergebnis | Anmerkung                                                                                |
| --------------------------------------- | ---------- | ---------- | -------- | ------------- | ---------------------------------------------------------------------------------------- |
| Einzahlung `deposit`                    | +          | ↑          | ↑        | –             |                                                                                          |
| Auszahlung `withdrawal`                 | −          | ↓          | ↓        | –             |                                                                                          |
| Transfer `transfer_out` / `transfer_in` | −/+        | Verteilung | –        | –             | Immer als Paar mit gleicher `transfer_group_id`, Summe exakt 0, in einer DB-Transaktion. |
| Pokerergebnis `poker_result`            | ±          | ±          | –        | Brutto        | Normalerweise **abgeleitet** aus Session/Turnier.                                        |
| Rake `rake`                             | −          | ↓          | –        | Gebühr        | Nur separat belasteter Rake (z. B. Live-Time-Charge).                                    |
| Turniergebühr `tournament_fee`          | −          | ↓          | –        | Gebühr        | Abgeleitet aus Turnierposten.                                                            |
| Sonstige Gebühr `other_fee`             | −          | ↓          | –        | Gebühr        | z. B. Auszahlungsgebühr der Plattform.                                                   |
| Bonus `bonus`                           | +          | ↑          | –        | – (separat)   |                                                                                          |
| Korrektur `correction`                  | ±          | ±          | –        | – (separat)   | Begründung Pflicht (DB-Constraint).                                                      |

Die Vorzeichenregeln sind als `CHECK`-Constraints in der Datenbank hinterlegt – eine falsch gerichtete Buchung ist technisch nicht speicherbar.

**Beispiel aus der Anforderung:** 200 € von Plattform A nach B

| Konto  | Buchung      | Betrag                                                     |
| ------ | ------------ | ---------------------------------------------------------- |
| A      | transfer_out | −200,00 €                                                  |
| B      | transfer_in  | +200,00 €                                                  |
| Gesamt |              | **±0,00 €**, Pokergewinn unverändert, Cashflow unverändert |

Transfergebühren (falls eine Plattform welche erhebt) werden als zusätzliche `other_fee`-Buchung erfasst, nicht als Differenz im Transferpaar.

## 4.3 Abgeleitete Buchungen aus Sessions und Turnieren

Sessions und Turniere sind die **fachliche Quelle**, das Ledger die **finanzielle Wahrheit**. Damit beide nie auseinanderlaufen:

- Beim Speichern einer Session/Teilnahme erzeugt der Service in **derselben DB-Transaktion** die zugehörigen Buchungen mit `origin = 'derived'` und Verweis auf die Quelle.
- Ändert sich die Quelle, werden ihre abgeleiteten Buchungen neu berechnet (alte Werte im `audit_log`).
- Abgeleitete Buchungen sind in der Oberfläche nicht direkt editierbar („Bearbeiten in Session …“).
- Wird eine Session mit `data_status = 'incomplete'` gespeichert, entsteht **keine** Ergebnisbuchung (siehe 4.6).

### Cashgame

```
result_cents = Σ cashout − (Σ buyin + Σ rebuy + Σ topup)
```

| Buchung        | Betrag                                                                    |
| -------------- | ------------------------------------------------------------------------- |
| `poker_result` | `result_cents` (Datum = Session-Ende)                                     |
| `rake`         | `−fees_charged_cents`, nur wenn > 0 (separat belastet, z. B. Time Charge) |

`rake_attributed_cents` (im Ergebnis bereits enthaltener Rake) erzeugt **keine** Buchung.

### Turnier

Je Teilnahme aus `tournament_entry_items`:

```
Einsatz      = Σ stake_cents  der Posten buyin, reentry, rebuy, addon
Gebühren     = Σ fee_cents    der Posten buyin, reentry, rebuy, addon
Rückfluss    = Σ stake_cents  der Posten prize, bounty
Brutto       = Rückfluss − Einsatz
Netto        = Brutto − Gebühren
Investition  = Einsatz + Gebühren
```

| Buchung          | Betrag      |
| ---------------- | ----------- |
| `poker_result`   | `Brutto`    |
| `tournament_fee` | `−Gebühren` |

**Beispiel:** MTT 10 € + 1 € Gebühr, 1 Re-Entry (10 + 1), Add-on 10 € (ohne Gebühr), Platz 7 mit 85 € Preisgeld + 12,50 € Bounties

|                     | Betrag                         |
| ------------------- | ------------------------------ |
| Einsatz             | 30,00 €                        |
| Gebühren            | 2,00 €                         |
| Investition         | 32,00 €                        |
| Rückfluss           | 97,50 €                        |
| Brutto              | +67,50 €                       |
| Netto               | **+65,50 €**                   |
| Kontostand-Änderung | +67,50 − 2,00 = **+65,50 €** ✓ |

## 4.4 Rake: niemals doppelt

Es gibt zwei grundverschiedene Arten von Rake:

| Art                          | Beispiel                                                                       | Wirkung aufs Konto         | Behandlung                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Eingebetteter Rake**       | Online-Cashgame: Rake wird aus dem Pot genommen, bevor der Gewinner ihn erhält | steckt bereits im Ergebnis | nur **informativ** (`rake_attributed_cents`, in Phase 2 `hands.rake`). Niemals buchen, niemals abziehen. |
| **Belasteter Rake / Gebühr** | Live-Time-Charge, Turniergebühr, Auszahlungsgebühr                             | zusätzlicher Abfluss       | als Buchung (`rake`, `tournament_fee`, `other_fee`) → mindert Netto                                      |

Konsequenz für die Anzeige:

- **Nettogewinn** = tatsächliches Ergebnis (das, was auf dem Konto ankommt).
- **„Gezahlter Rake gesamt“** = eingebetteter Rake (informativ) + belasteter Rake – mit klarer Aufschlüsselung.
- **„Ergebnis vor Rake“** (optional) = Netto + eingebetteter Rake + belasteter Rake.

**Regel pro Datenquelle** (wird im jeweiligen Adapter festgelegt und getestet):

| Quelle                             | Ergebnisfeld                                                                                                   | Rake                                                                                             |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Manuell Cashgame                   | Cashout − Buy-ins (Netto am Tisch)                                                                             | optionales Feld „davon Rake (geschätzt/bekannt)“ = informativ; „Time Charge/Gebühren“ = belastet |
| Manuell Turnier                    | Posten mit Einsatz/Gebühr getrennt                                                                             | Gebühr = belastet                                                                                |
| Generischer CSV/XLSX-Import        | Spaltenvertrag in der Vorlage: `ergebnis` ist **netto am Tisch**, `rake_info` informativ, `gebuehr` belastet   | wie manuell                                                                                      |
| bwin (nach Analyse echter Dateien) | wird anhand der Beispieldateien bestimmt und dokumentiert                                                      | Test mit realer Beispielhand Pflicht                                                             |
| Handhistorie allgemein (Phase 2)   | Hero-Netto je Hand = gewonnener Betrag − investierter Betrag (Rake ist im gewonnenen Betrag bereits abgezogen) | `hands.rake` informativ                                                                          |

## 4.5 Kontostandsabgleich

Online-Plattformen zeigen einen realen Kontostand. Über „Kontostand abgleichen“ wird der reale Wert erfasst:

- Differenz = 0 → Abgleich dokumentiert (`balance_snapshots`).
- Differenz ≠ 0 → Die App zeigt die Differenz und bietet an: (a) fehlende Session/Buchung nachtragen oder (b) Korrekturbuchung mit Begründung anlegen. Eine Differenz wird **nie** automatisch als Pokergewinn verbucht.

## 4.6 Unvollständige Daten

| Situation                                                                                              | Verhalten                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cashgame ohne Cashout-Information (z. B. Handhistorie endet mitten in der Session, Endstack unbekannt) | `data_status = 'incomplete'` mit Grund; **keine** Ergebnisbuchung; Session in Listen markiert; aus Gewinnstatistiken ausgeschlossen, Hinweis „n Sessions unvollständig“. |
| Turnier läuft noch (`status = 'running'`)                                                              | Investition wird gebucht (Geld ist real vom Konto weg), Rückfluss erst bei Abschluss. In ROI/ITM nur abgeschlossene Turniere.                                            |
| Manuelle Vervollständigung                                                                             | Benutzer trägt Ergebnis ein → `data_status = 'manual'`, Buchung entsteht, Original im `import_records` bleibt erhalten.                                                  |
| Keine Händezahl                                                                                        | BB/100 für diese Session nicht berechenbar → Session fließt in Gewinn, aber nicht in BB/100; Anzeige „BB/100 basiert auf x von y Sessions“.                              |
| Keine Dauer                                                                                            | analog für Stundenlohn.                                                                                                                                                  |

## 4.7 Kennzahlen – verbindliche Definitionen

Alle Kennzahlen werden ausschließlich in `apps/server/src/domain/kpi.ts` berechnet und in der Oberfläche per Info-Symbol mit dieser Definition erklärt.

### Cashgame

| Kennzahl          | Formel                                                                                                     | Einbezogen                                                                          | Nicht einbezogen                           |
| ----------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------ |
| Nettogewinn       | Σ `poker_result` − Σ belastete Gebühren (Cash-Sessions)                                                    | Tischergebnis, Time Charge                                                          | Boni, Korrekturen, unvollständige Sessions |
| Gewinn nach Limit | Nettogewinn gruppiert nach (Variante, BB)                                                                  |                                                                                     |                                            |
| BB/100            | `(Σ Netto_i / BB_i) / Σ Hände × 100` – Netto jeder Session wird in **ihrer eigenen** Big Blind umgerechnet | nur Sessions mit Händezahl                                                          | Sessions ohne Händezahl                    |
| Hände             | Σ `hands_count`                                                                                            |                                                                                     |                                            |
| Stundenlohn       | Nettogewinn / gespielte **Wandzeit** in Stunden                                                            | Überlappende Tische werden zusammengeführt (2 Tische parallel 1 h = 1 h, nicht 2 h) | Sessions ohne Zeitangabe                   |
| NLH / PLO         | getrennte Gruppen                                                                                          |                                                                                     |                                            |

### Turniere (nur `status = 'finished'`)

| Kennzahl                 | Formel                                                                                                                                       | Festlegung                                                                                                                                                                                           |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Investition              | Σ (Einsatz + Gebühren) inkl. Re-Entries, Rebuys, Add-ons                                                                                     |                                                                                                                                                                                                      |
| Nettogewinn              | Σ Rückfluss − Σ Investition                                                                                                                  | Bounties sind Rückfluss                                                                                                                                                                              |
| **ROI**                  | Nettogewinn / Investition × 100                                                                                                              | Gebühren **inklusive** (sonst wäre ROI geschönt)                                                                                                                                                     |
| **ABI**                  | Σ Investition / Anzahl Turniere                                                                                                              | Gebühren und Re-Entries **inklusive**; zusätzlich angezeigt: „ABI ohne Gebühr“ = Σ Einsatz / Anzahl. _(Abweichung zur Formel im Auftrag „Buy-ins / Anzahl“: bitte bestätigen, siehe offene Fragen.)_ |
| **ITM**                  | Anzahl Teilnahmen mit `is_itm = 1` / Anzahl Turniere × 100                                                                                   | Nur Bounties ohne bezahlten Platz = **nicht** ITM                                                                                                                                                    |
| Anzahl Turniere          | Anzahl Teilnahmen (eine Teilnahme mit Re-Entries = 1 Turnier)                                                                                |                                                                                                                                                                                                      |
| Größter Gewinn           | max(Netto je Teilnahme)                                                                                                                      |                                                                                                                                                                                                      |
| Ø Platzierung            | Mittelwert `finish_position`; zusätzlich **Ø relative Platzierung** = Platz / Teilnehmer (aussagekräftiger bei unterschiedlichen Feldgrößen) | nur Teilnahmen mit beiden Werten                                                                                                                                                                     |
| Gewinn nach Buy-in-Level | Gruppierung nach Einsatz je Entry (inkl. Gebühr) in Stufen, z. B. ≤ 1 €, ≤ 5 €, ≤ 11 €, ≤ 22 €, ≤ 55 €, > 55 € (konfigurierbar)              |                                                                                                                                                                                                      |
| Spin & Go                | eigene Gruppe; ITM nicht sinnvoll → stattdessen „Gewinnquote“ und Verteilung der Multiplikatoren                                             |                                                                                                                                                                                                      |

### Stichprobengüte

Jede Kennzahl liefert neben dem Wert die Stichprobengröße. Unter festen Schwellen wird sie gekennzeichnet (Schwellen konfigurierbar, Vorschlag):

| Kennzahl    | „geringe Aussagekraft“ unter                      |
| ----------- | ------------------------------------------------- |
| BB/100      | 10.000 Hände (unter 1.000 Hände: Wert ausgegraut) |
| ROI         | 200 Turniere                                      |
| ITM         | 100 Turniere                                      |
| Stundenlohn | 50 Spielstunden                                   |

## 4.8 Pflichttests (Auszug, vollständig in der Roadmap)

- Einzahlung erhöht Kontostand und Cashflow, Pokergewinn unverändert.
- Auszahlung reduziert Kontostand und Cashflow, Pokergewinn unverändert.
- Transfer: beide Konten ändern sich, Gesamtbankroll und Gewinn unverändert; einseitiger Transfer wird abgelehnt.
- Cashgame mit eingebettetem Rake: Netto = Cashout − Buy-ins, Rake nicht nochmals abgezogen.
- Cashgame mit Time Charge: Netto = Tischergebnis − Time Charge.
- Turnierbeispiel aus 4.3 ergibt exakt +65,50 €; ROI = 204,6875 % → Anzeige 204,7 %.
- Bilanzgleichung gilt nach jeder beliebigen Buchungsfolge (Property-Based-Test mit zufälligen Buchungsfolgen).
- Unvollständige Session erzeugt keine Ergebnisbuchung.
- Rundung: Quoten werden aus Cent-Summen berechnet, Rundung nur bei der Anzeige.
