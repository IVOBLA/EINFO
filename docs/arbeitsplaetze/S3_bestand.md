# AP3 – Bestandsinventar / Zwischenstand

Basis: main 71156c7, unabhängiger Benchmark-PR #1007 bleibt unberührt.
Quelle: SKKM Richtlinie für das Führen im Katastropheneinsatz, 15.12.2006, S. 39–44.

| SKKM-Aufgabe | Bestand | Abweichung/Lücke | Quelle |
|---|---|---|---|
| Gesamtlage beurteilen | Einsatzboard, Lagekarte, vorhandene Analyse im Aufgabenboard | keine eigene Beurteilungsverwaltung | S. 43 |
| Durchführung planen und Aufträge ausarbeiten | Einsatzboard, Aufgaben, Meldungen | kein eigenes Planungs-/Befehlsverfahren; keine neue Maske | S. 43 |
| Einzelerledigungen zusammenfassen | Aufgabenboard Erledigt | keine separate Auswertung | S. 43 |
| Einsatztagebuch führen | EinsatztagebuchPanel, EtbTransferButton, protokolle/edit | KI-Rollenbeschreibungen ordneten ETB S2 statt S3 zu; lokal korrigiert | S. 43 |
| Stellvertretung LtStb | bestehender Online-Fallback | unverändert; vollständige GUI-Prüfung offen | S. 39,43 |
| Lagekarte und Einsatzstellenübersicht | bestehende Lagekarte und MapModal, Einsatzboard | Lagekarte eigenes Fenster, keine Änderung der Bridge | S. 42 |

Bestandskomponenten und APIs entsprechen dem S1-Inventar; das Einsatzboard wird nicht kopiert, sondern als JSX-Bereich wiederverwendet.
Die bestehende S1-Konfiguration bleibt gültig. Nicht konfigurierte Rollen erhalten keine automatische neue Ansicht.
Das ETB-Recht über protokolle steuert zugleich Journaldownloads; keine zweite Rechteverwaltung.
Personalrecht kann explizit erweitert werden, ohne taktische Schreibrechte zu gewähren (S1 Standard, S. 41).
Druck: bestehendes Einsatzübersichts-PDF; kein eigener Personallage-Druck.
Die Rollen S2/S4–S7 werden nicht fachlich umgesetzt. SKKM regelt keine konkreten Software-App-Schlüssel.

Prüfstand: gezielte Katalog-/Personaltests 10/10; Frontend-Build erfolgreich. Vollständige Abnahme, Playwright, Doku-Build und CI/Codex offen. Kein Lasttest.
