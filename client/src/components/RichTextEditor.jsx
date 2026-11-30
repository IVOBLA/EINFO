// client/src/components/RichTextEditor.jsx
//
// WYSIWYG-Editor (TipTap) für E-Mails und Vorlagen. Liefert HTML (onChange(html)).
// Funktionen: Fett, Kursiv, Unterstrichen, Überschrift, Aufzählung, Nummerierung, Zitat, Link, Trennlinie,
// Rückgängig/Wiederholen. Der Server bereinigt das HTML vor dem Versand zusätzlich.
import React, { useEffect } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";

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
        lang: "de-AT",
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
