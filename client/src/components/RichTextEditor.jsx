// client/src/components/RichTextEditor.jsx
//
// WYSIWYG-Editor (TipTap) für E-Mails und Vorlagen. Liefert HTML (onChange(html)).
// Funktionen: Fett, Kursiv, Unterstrichen, Schriftfarbe, Hervorheben (Hintergrundfarbe), Überschrift, Aufzählung, Nummerierung, Zitat, Link, Trennlinie,
// Rückgängig/Wiederholen. Der Server bereinigt das HTML vor dem Versand zusätzlich.
import React, { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";
import TextStyle from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";

// Farben als Hex: E-Mail-Programme und die Bereinigung am Server (sanitize-html) erlauben nur #rgb/#rrggbb
const TEXT_COLORS = [
  ["Schwarz", "#000000"], ["Dunkelgrau", "#4b5563"], ["Rot", "#dc2626"], ["Dunkelrot", "#991b1b"], ["Orange", "#ea580c"],
  ["Gelb/Ocker", "#ca8a04"], ["Grün", "#16a34a"], ["Dunkelgrün", "#166534"], ["Blau", "#2563eb"], ["Dunkelblau", "#1e3a8a"], ["Violett", "#7c3aed"],
];
const MARK_COLORS = [["Gelb", "#fef08a"], ["Grün", "#bbf7d0"], ["Rot", "#fecaca"], ["Blau", "#bfdbfe"], ["Orange", "#fed7aa"], ["Grau", "#e5e7eb"]];

/** Farbauswahl: feste Palette + freie Farbe (Farbwähler des Browsers) + "keine Farbe" */
function ColorMenu({ title, icon, colors, current, onPick, onClear }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <span className="relative" ref={ref}>
      <button type="button" title={title} aria-label={title} aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen((o) => !o)}
        className="min-w-[28px] rounded px-1.5 py-0.5 text-sm hover:bg-gray-200">
        {icon}<span className="ml-0.5 inline-block h-1.5 w-3 align-middle" style={{ background: current || "transparent", border: "1px solid #9ca3af" }} />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-44 rounded border bg-white p-2 shadow-lg" role="menu">
          <div className="grid grid-cols-6 gap-1">
            {colors.map(([name, hex]) => (
              <button key={hex} type="button" title={name} aria-label={name} onMouseDown={(e) => e.preventDefault()}
                onClick={() => { onPick(hex); setOpen(false); }}
                className={`h-5 w-5 rounded border ${current?.toLowerCase() === hex ? "ring-2 ring-blue-600" : ""}`} style={{ background: hex }} />
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 text-xs">
            <label className="flex items-center gap-1">Andere
              <input type="color" className="h-5 w-7 cursor-pointer border-0 p-0" value={current || "#000000"}
                onChange={(e) => onPick(e.target.value)} />
            </label>
            <button type="button" className="underline" onMouseDown={(e) => e.preventDefault()} onClick={() => { onClear(); setOpen(false); }}>keine</button>
          </div>
        </div>
      )}
    </span>
  );
}

function Btn({ on, active, disabled, title, children }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={!!active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()} // Auswahl im Editor behalten
      onClick={on}
      className={`min-w-[28px] rounded px-1.5 py-0.5 text-sm ${active ? "bg-blue-600 text-white" : "hover:bg-gray-200"} disabled:opacity-40`}
    >
      {children}
    </button>
  );
}

export default function RichTextEditor({ value = "", onChange, placeholder = "", minHeight = 220, readOnly = false, className = "" }) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [2, 3] } }),
      Underline,
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      Link.configure({ openOnClick: false, autolink: true, HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" } }),
    ],
    content: value || "",
    editable: !readOnly,
    editorProps: {
      attributes: {
        class: "prose-mail max-w-none px-3 py-2 focus:outline-none",
        style: `min-height:${minHeight}px`,
        "aria-label": placeholder || "Text",
        spellcheck: "true",
        lang: "de", // "de": Firefox findet damit jedes installierte deutsche Wörterbuch (de-AT oft nicht vorhanden)
      },
    },
    onUpdate: ({ editor: ed }) => onChange?.(ed.isEmpty ? "" : ed.getHTML()),
  });

  // Inhalt von außen ersetzen (z. B. Vorlage gewählt), ohne die eigene Eingabe zu überschreiben
  useEffect(() => {
    if (!editor) return;
    const cur = editor.isEmpty ? "" : editor.getHTML();
    if ((value || "") !== cur) editor.commands.setContent(value || "", false);
  }, [value, editor]);

  if (!editor) return <div className={`rounded border bg-white ${className}`} style={{ minHeight }} />;
  const c = () => editor.chain().focus();
  const setLink = () => {
    const prev = editor.getAttributes("link").href || "https://";
    // eslint-disable-next-line no-alert
    const url = window.prompt("Link-Adresse:", prev);
    if (url === null) return;
    if (!url.trim() || url === "https://") c().unsetLink().run();
    else c().extendMarkRange("link").setLink({ href: url.trim() }).run();
  };

  return (
    <div className={`rounded border bg-white ${className}`}>
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-0.5 border-b bg-gray-50 px-1 py-0.5" role="toolbar" aria-label="Formatierung">
          <Btn title="Fett (Strg+B)" active={editor.isActive("bold")} on={() => c().toggleBold().run()}><b>B</b></Btn>
          <Btn title="Kursiv (Strg+I)" active={editor.isActive("italic")} on={() => c().toggleItalic().run()}><i>I</i></Btn>
          <Btn title="Unterstrichen (Strg+U)" active={editor.isActive("underline")} on={() => c().toggleUnderline().run()}><u>U</u></Btn>
          <ColorMenu title="Schriftfarbe" icon={<span className="font-bold">A</span>} colors={TEXT_COLORS}
            current={editor.getAttributes("textStyle").color} onPick={(hex) => c().setColor(hex).run()} onClear={() => c().unsetColor().run()} />
          <ColorMenu title="Hervorheben (Hintergrund)" icon={<span>🖍</span>} colors={MARK_COLORS}
            current={editor.getAttributes("highlight").color} onPick={(hex) => c().setHighlight({ color: hex }).run()} onClear={() => c().unsetHighlight().run()} />
          <span className="mx-1 h-4 w-px bg-gray-300" />
          <Btn title="Überschrift" active={editor.isActive("heading", { level: 3 })} on={() => c().toggleHeading({ level: 3 }).run()}>H</Btn>
          <Btn title="Aufzählung" active={editor.isActive("bulletList")} on={() => c().toggleBulletList().run()}>•</Btn>
          <Btn title="Nummerierung" active={editor.isActive("orderedList")} on={() => c().toggleOrderedList().run()}>1.</Btn>
          <Btn title="Zitat" active={editor.isActive("blockquote")} on={() => c().toggleBlockquote().run()}>❝</Btn>
          <Btn title="Link" active={editor.isActive("link")} on={setLink}>🔗</Btn>
          <Btn title="Trennlinie" on={() => c().setHorizontalRule().run()}>―</Btn>
          <span className="mx-1 h-4 w-px bg-gray-300" />
          <Btn title="Rückgängig (Strg+Z)" disabled={!editor.can().undo()} on={() => c().undo().run()}>↶</Btn>
          <Btn title="Wiederholen (Strg+Y)" disabled={!editor.can().redo()} on={() => c().redo().run()}>↷</Btn>
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}
