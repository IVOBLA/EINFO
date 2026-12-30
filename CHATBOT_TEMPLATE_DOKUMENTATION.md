# EINFO Chatbot - Template Dokumentation

Aufstellung der Prompt-Vorlagen des Chatbots und ihrer Verwendung.

---

## Übersicht

Es gibt **8 mitgelieferte Prompt-Vorlagen**. Sie liegen in PostgreSQL Config und werden im Adminpanel bearbeitet. Der Seed für Neuinstallationen ist `server/db/seeds/prompt-templates.json`.

| Vorlage | Verwendung |
|---|---|
| `chat_system_prompt.txt`, `chat_user_prompt.txt` | Stabschat |
| `situation_question_system.txt` | Lagefragen in ESAS |
| `situation_analysis_system.txt`, `situation_analysis_user.txt` | Lageanalyse |
| `summarization_system.txt`, `summarization_user.txt` | Zusammenfassung der Lage |
| `json_repair_system.txt` | Reparatur ungültiger JSON-Antworten |

**Die Übung verwendet keine dieser Vorlagen.** Sie läuft nach dem Drehbuch der Szenariovorlage, siehe `chatbot/server/scenarios/README.md`. Der kurze Prompt zum Beurteilen unklarer Meldungen steht fest in `server/utils/scenarioRecognition.mjs`, weil er zum Antwortformat und zu den Kennungen des Drehbuchs passen muss.

---

## Stabschat

### `chat_system_prompt.txt`

**Verwendung:** Im **Stabschat**. Während einer laufenden Übung ist er gesperrt

**Zweck:** System-Prompt für Fragen und Antworten zu Katastropheneinsätzen

**Trigger:**
```javascript
// In llm_client.js, Zeile 241-242
const systemPrompt = buildSystemPromptChat();
const userPrompt = buildUserPromptChat(question, knowledgeContext, ...);
```

**Aufgaben:**
- Fragen zu Katastropheneinsätzen beantworten
- Stabsarbeit (S1-S6, Einsatzleiter, LtStb) erklären
- Lokale Richtlinien und Verfahren erläutern
- Wissen aus der Knowledge-Base nutzen

**Regeln:**
- Immer auf Deutsch
- **AUSFÜHRLICH** und informativ
- Wissenskontext vollständig nutzen und zitieren
- Feuerwehr-Fachsprache erwünscht
- Ehrlich sagen wenn Kontext nicht ausreicht

**Antwort-Stil:**
1. Direkte Antwort auf die Frage
2. Details aus Wissenskontext ergänzen
3. Zusammenhänge und Hintergründe erklären
4. Praktische Hinweise geben

---

### `chat_user_prompt.txt`

**Verwendung:** Im **Stabschat** als User-Prompt

**Zweck:** Stellt die Frage zusammen mit Kontext und Anweisungen

**Dynamische Platzhalter:**
- `{{question}}` - Die Frage des Benutzers
- `{{disasterContext}}` - Aktuelle Lage und Verlauf (max. 1000 Zeichen)
- `{{learnedResponses}}` - Gelernte Antworten aus Feedback (max. 800 Zeichen)
- `{{knowledgeContext}}` - Wissen aus der RAG-Knowledge-Base

**Trigger:** Gleicher wie beim System-Prompt

**Anweisungen für die Antwort:**
1. **Wissen nutzen, nur belegte Quellen nennen:** Dateinamen, Zitate, Paragraphen und Seitenzahlen nur, wenn sie im Abschnitt „WISSEN AUS DER KNOWLEDGE-BASE“ wörtlich vorkommen. Ob Fundstellen vorliegen, entscheidet ESAS: Ohne Fundstellen steht dort „Keine Fundstelle in der Wissensbasis.“ und ESAS ergänzt den Hinweis unter der Antwort
2. **Kontext berücksichtigen:** Katastrophen-Kontext und gelernte Antworten einbeziehen
3. **Strukturiert antworten:** Klar beginnen, Details ergänzen, Aufzählungen nutzen
4. **Qualität vor Kürze:** Ausführliche Antworten bevorzugen
5. **Ehrlichkeit:** Klar sagen wenn Wissenskontext nicht ausreicht

---

## Lageanalyse

### `situation_analysis_system.txt`, `situation_analysis_user.txt`

**Verwendung:** Automatische und manuelle **Lageanalyse** mit Vorschlägen je Stabsstelle

**Dynamische Platzhalter:**
- `{{rolesDescription}}` - Rollen mit Aufgabenbereich aus `ROLE_DESCRIPTIONS` (`chatbot/server/prompts.js`)
- `{{disasterSummary}}` - Einsatzdaten, Wetter und Pegel
- `{{excludeContext}}` - Bestehende Aufgaben und bewertete Vorschläge, nur bei einer einzelnen Rolle
- `{{ragContext}}` - Wissensbasis und gepflegte Informationen

**Regeln:**
1. **Tatsachen und Offenes trennen:** Offenes bleibt offen, Annahmen beginnen mit „Annahme:“
2. **Erledigtes nicht wiederholen:** in `summary` nennen, höchstens das fehlende Ergebnis abfragen
3. **Nur bei Bedarf vorschlagen:** höchstens 3 Vorschläge je Rolle, sonst leere Liste
4. **Menschen in Not und Rettungswege zuerst**, zuständige Stelle je Bereich (ÖBB, Wasserversorger, Netzbetreiber)
5. **Keine Beispiele mit Orten, Zahlen oder Zeiten:** Modelle übernehmen sie als Tatsachen

**Antwortformat:** JSON mit `situation` und `rolesSuggestions`. Die Schlüssel nicht ändern, ESAS liest sie aus.

---

## Hilfsvorlage

### `json_repair_system.txt`

**Verwendung:** Wenn das LLM **ungültiges JSON** zurückgibt

**Zweck:** Repariert defektes JSON durch erneuten LLM-Aufruf

**Funktion:** Kurzer Prompt, der JSON aus dem Text extrahiert und repariert. Die Antwort enthält nur das reparierte JSON.

---

## Dynamische Kontexte (nicht Template-Dateien)

Diese Daten werden zur Laufzeit generiert und in Templates eingefügt:

### Disaster Context
- **Quelle:** `disaster_context.js`
- **Funktion:** `getDisasterContextSummary()`
- **Verwendet in:** Stabschat
- **Zweck:** Verlauf und Entwicklung der aktuellen Katastrophenlage
- **Max. Länge:** 1000 Zeichen

### Learned Responses
- **Quelle:** `llm_feedback.js`
- **Funktion:** `getLearnedResponsesContext()`
- **Verwendet in:** Stabschat
- **Zweck:** Positiv bewertete frühere LLM-Antworten als Lernkontext
- **Max. Länge:** 800 Zeichen

### RAG Knowledge Context
- **Quelle:** `rag/rag_vector.js`
- **Funktion:** `getKnowledgeContextVector()`
- **Verwendet in:** Stabschat
- **Zweck:** Relevante Dokumente aus der Vektor-Datenbank
- **Berechnet:** Mittels Embedding-Ähnlichkeit

---

## Hinweise zum Anpassen

1. Platzhalter in `{{name}}` unverändert lassen.
2. Anweisungen auf Deutsch schreiben, Grenzen ausdrücklich nennen.
3. Nach einer Änderung mit einer Testfrage prüfen.
4. Angepasste Vorlagen überschreibt ein Update nicht. Nur unveränderte ausgelieferte Fassungen werden ersetzt.
