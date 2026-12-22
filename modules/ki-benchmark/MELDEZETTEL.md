# Meldezettel für den KI-Benchmark – Lieferformat

Damit misst ESAS, wie gut ein Bildmodell Handschrift auf Meldezetteln liest. Nötig sind echte, ausgefüllte Zettel und
der von Hand geprüfte Text je Feld.

> **Datenschutz:** Echte Meldezettel nie in das Repository, in ein Issue, in eine PR oder an Dritte geben. Der Import
> erfolgt ausschließlich im Adminpanel des eigenen ESAS. Namen und Telefonnummern vor dem Scannen unkenntlich machen
> oder erfundene Meldungen von Hand schreiben. Die Ausschnitte sind Teil der ESAS-Datensicherung.

## 1. Zettel vorbereiten

- **Vordrucke mit Passmarken sind erforderlich.** ESAS findet die Felder nur über die Winkel an den Rahmenecken. Zettel
  ohne Passmarken, Fotos fremder Vordrucke und Kopien mit abgeschnittenem Rand werden abgelehnt.
- **Am besten Leerformulare aus ESAS drucken** (Druck mit Passmarken im Adminpanel aktiviert) und von Hand ausfüllen.
- Gedruckte Meldungen mit QR-Code sind möglich, wenn der Ausdruck höchstens 60 Tage alt ist. Dort zählt nur Handschrift
  in Feldern, die beim Druck leer waren.
- Verschiedene Personen und Stifte verwenden. Einige Felder leer lassen: Damit wird gemessen, ob ein Modell Text erfindet.
- Scannen mit 300 dpi, Graustufen oder Farbe, das ganze Blatt.

## 2. ZIP-Datei

```text
meldezettel.zip
├── scans/
│   ├── blatt01.png
│   ├── blatt02.jpg
│   └── stapel.pdf
└── solltext.csv
```

- `scans/` enthält ganze Blätter als PNG, JPEG oder PDF, je Datei höchstens 25 MB, je PDF höchstens 30 Seiten.
- Dateinamen ohne Umlaute und Sonderzeichen. Unterordner in `scans/` sind erlaubt und gehören zum Namen.
- Höchstens 200 MB, 60 Dateien und 500 Feldreferenzen je Import. Größere Bestände auf mehrere ZIP-Dateien aufteilen.
- Keine verschlüsselte ZIP-Datei.

## 3. `solltext.csv`

Trennzeichen Strichpunkt, erste Zeile genau `datei;feld;solltext`. Speichern als „CSV UTF-8“; das gewöhnliche
Excel-CSV wird auch gelesen. Eine Vorlage gibt es im Adminpanel beim Import.

```csv
datei;feld;solltext
blatt01.png;datum;01.06.2026
blatt01.png;information;"Fiktives Beispiel; Keller überflutet"
blatt01.png;m0.massnahme;
stapel.pdf#2;anvon;FF Musterort
```

- `datei`: Name in `scans/`. Bei PDF mit mehreren Seiten `#Seite` anhängen, ohne Angabe gilt Seite 1.
- `feld`: siehe Tabelle. Je Blatt nur die Felder anführen, die gemessen werden sollen.
- `solltext`: genau das, was auf dem Zettel steht, auch mit Schreibfehlern und Abkürzungen. **Leeres Feld = leerer
  Solltext.** Texte mit Strichpunkt, Anführungszeichen oder Zeilenumbruch in `"…"` setzen, `"` darin verdoppeln.

| Feld | Bedeutung | Format des Solltexts |
|------|-----------|----------------------|
| `datum` | Datum | `TT.MM.JJJJ`, auch wenn der Zettel kürzer schreibt |
| `zeit` | Uhrzeit | `HH:MM` |
| `zu` | Bezug auf Protokollnummer | nur Ziffern |
| `anvon` | Von / An | wie geschrieben |
| `kanal` | Kanal | wie geschrieben |
| `information` | Information/Auftrag (Leerformular) | wie geschrieben, mit Zeilenumbrüchen |
| `informationAddition` | Handschrift unter dem gedruckten Text (gedruckte Meldung) | wie geschrieben |
| `rueckmeldung1` | Rückmeldung 1 | wie geschrieben |
| `ergehtAnText` | Externer Empfänger | wie geschrieben |
| `m0.massnahme` … `m4.massnahme` | Maßnahme 1 bis 5 | wie geschrieben |
| `m0.verantwortlich` … `m4.verantwortlich` | Verantwortlich 1 bis 5 | wie geschrieben |

**Umfang:** mindestens **50 Feldreferenzen** für den vollständigen Scan-Katalog, zum Beispiel 10 Blätter mit je fünf
Feldern. Etwa jedes fünfte Feld leer.

## 4. Import und Lauf im Adminpanel

1. *KI-Modellbenchmark → Meldezettel importieren*: ZIP-Datei wählen, Echtheit, Datenschutz und Solltexte bestätigen.
2. Bei einem Fehler wird **nichts** gespeichert. Die Liste nennt Zeile und Ursache, ohne den Solltext zu wiederholen.
3. Die Abdeckung im Standardkatalog zeigt „Meldezettel-Scan“ mit der Zahl der aktiven Referenzen.
4. *Aufgabe und Umfang → Meldezettel-Scan* wählen, bei Bedarf Vergleichsmodelle mit Bilderkennung hinzufügen, planen
   und starten.
5. „Ergebnisse vergleichen“ zeigt Zeichen- und Wortfehler, exakt gelesene, falsch befüllte und ausgelassene Felder.

**Korrektur:** Solltext in der CSV ändern und dieselben Scan-Dateien erneut importieren. Unveränderte Ausschnitte bleiben,
geänderte erhalten eine neue Revision. Nicht mehr benötigte Referenzen unter „Eigene Fälle“ deaktivieren.

ESAS speichert nur die Feld-Ausschnitte und Solltexte, nicht die ganzen Blätter und keine Dateinamen. Scan-Läufe haben
kein Prüfpaket, weil echte Meldezettel ESAS nicht verlassen.
