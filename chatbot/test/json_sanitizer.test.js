// test/json_sanitizer.test.js
import { describe, it, expect } from 'vitest';
import { extractJsonObject } from '../server/json_sanitizer.js';

describe('JSON Sanitizer', () => {
  describe('extractJsonObject', () => {
    it('sollte valides JSON extrahieren', () => {
      const text = '{"test": "value"}';
      const result = extractJsonObject(text);
      expect(result).toEqual({ test: 'value' });
    });

    it('sollte JSON aus Text mit Markdown-Blöcken extrahieren', () => {
      const text = '```json\n{"test": "value"}\n```';
      const result = extractJsonObject(text);
      expect(result).toEqual({ test: 'value' });
    });

    it('sollte JSON mit Llama-Tokens extrahieren', () => {
      const text = '<|begin_of_text|>{"test": "value"}<|end_of_text|>';
      const result = extractJsonObject(text);
      expect(result).toEqual({ test: 'value' });
    });

    it('sollte trailing commas entfernen', () => {
      const text = '{"test": "value",}';
      const result = extractJsonObject(text);
      expect(result).toEqual({ test: 'value' });
    });

    it('sollte doppelte Kommas entfernen', () => {
      const text = '{"test": "value",, "test2": "value2"}';
      const result = extractJsonObject(text);
      expect(result).toHaveProperty('test');
      expect(result).toHaveProperty('test2');
    });

    it('sollte NaN durch null ersetzen', () => {
      const text = '{"test": NaN}';
      const result = extractJsonObject(text);
      expect(result).toEqual({ test: null });
    });

    it('sollte Infinity durch null ersetzen', () => {
      const text = '{"test": Infinity, "test2": -Infinity}';
      const result = extractJsonObject(text);
      expect(result).toEqual({ test: null, test2: null });
    });

    it('sollte null zurückgeben bei ungültigem JSON', () => {
      const text = 'This is not JSON at all';
      const result = extractJsonObject(text);
      expect(result).toBeNull();
    });

    it('sollte leeren String handhaben', () => {
      const result = extractJsonObject('');
      expect(result).toBeNull();
    });

    it('sollte verschachtelte Objekte extrahieren', () => {
      const text = '{"operations": {"board": {"createIncidentSites": []}}}';
      const result = extractJsonObject(text);
      expect(result).toHaveProperty('operations');
      expect(result.operations).toHaveProperty('board');
      expect(result.operations.board).toHaveProperty('createIncidentSites');
      expect(Array.isArray(result.operations.board.createIncidentSites)).toBe(true);
    });

    it('sollte Arrays korrekt extrahieren', () => {
      const text = '[{"id": 1}, {"id": 2}]';
      const result = extractJsonObject(text);
      expect(Array.isArray(result)).toBe(true);
      expect(result).toHaveLength(2);
    });

    it('sollte Unicode-Zeichen handhaben', () => {
      const text = '{"text": "Überschwemmung äußerste Maßnahme"}';
      const result = extractJsonObject(text);
      expect(result).toEqual({ text: 'Überschwemmung äußerste Maßnahme' });
    });
  });

  describe('Complex JSON Scenarios', () => {
    it('sollte komplexes Operations-JSON mit allen Feldern extrahieren', () => {
      const text = `{
        "operations": {
          "board": {
            "createIncidentSites": [
              {
                "id": "incident-1",
                "content": "Hochwasser in der Innenstadt",
                "ort": "Hauptstraße 10"
              }
            ],
            "updateIncidentSites": []
          },
          "aufgaben": {
            "create": [
              {
                "title": "Evakuierung vorbereiten",
                "responsible": "S3"
              }
            ],
            "update": []
          },
          "protokoll": {
            "create": [
              {
                "information": "Lage erkundet",
                "anvon": "S2"
              }
            ]
          }
        },
        "analysis": "Situation erfordert sofortiges Handeln"
      }`;

      const result = extractJsonObject(text);
      expect(result).not.toBeNull();


      expect(result.operations.board.createIncidentSites).toHaveLength(1);
      expect(result.operations.aufgaben.create).toHaveLength(1);
      expect(result.operations.protokoll.create).toHaveLength(1);
    });

    it('sollte JSON mit vielen Llama-Artefakten bereinigen', () => {
      const text = `<|begin_of_text|>[INST]<<SYS>>System<</SYS>>[/INST]
      \`\`\`json
      {
        "operations": {
          "board": {"createIncidentSites": []},
        }
      }
      \`\`\`<|eot_id|>`;

      const result = extractJsonObject(text);
      expect(result).not.toBeNull();
      expect(result).toHaveProperty('operations');
    });
  });
});
