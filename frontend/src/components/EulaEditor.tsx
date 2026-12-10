import { useEditor, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Paragraph from '@tiptap/extension-paragraph'
import type { JSONContent } from '@tiptap/core'
import { useEffect } from 'react'
import type { EulaContent } from '../lib/eula-content'
import { emptyEulaDocument } from '../lib/eula-content'

const IndentedParagraph = Paragraph.extend({
  addAttributes() {
    return {
      indent: {
        default: 0,
        parseHTML: element => Math.min(4, Number(element.getAttribute('data-indent')) || 0),
        renderHTML: attributes => ({
          'data-indent': attributes.indent,
          style: `padding-left: ${attributes.indent * 1.5}rem`,
        }),
      },
    }
  },
})

const extensions = [
  StarterKit.configure({
    paragraph: false,
    blockquote: false,
    codeBlock: false,
    horizontalRule: false,
    code: false,
    strike: false,
    underline: false,
    link: false,
    heading: { levels: [1, 2, 3] },
  }),
  IndentedParagraph,
]

type PaneProps = {
  value: JSONContent
  onChange: (value: JSONContent) => void
  label: string
}

const EulaEditorPane = ({ value, onChange, label }: PaneProps) => {
  const editor = useEditor({
    extensions,
    content: value,
    onUpdate: ({ editor: current }) => onChange(current.getJSON()),
    editorProps: {
      attributes: {
        'aria-label': label,
        class: 'min-h-48 p-3 text-sm leading-relaxed outline-none [&_h1]:text-lg [&_h2]:text-base [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-6 [&_ol]:pl-6',
      },
      handleKeyDown: (_view, event) => {
        if (event.key !== 'Tab' || !editor) return false
        const changed = event.shiftKey
          ? editor.chain().focus().liftListItem('listItem').run()
          : editor.chain().focus().sinkListItem('listItem').run()
        if (!changed && editor.isActive('paragraph')) {
          const current = Number(editor.getAttributes('paragraph').indent) || 0
          const next = Math.max(0, Math.min(4, current + (event.shiftKey ? -1 : 1)))
          if (next === current) return false
          editor.chain().focus().updateAttributes('paragraph', {
            indent: next,
          }).run()
        } else if (!changed) {
          return false
        }
        event.preventDefault()
        return true
      },
    },
  })

  useEffect(() => {
    if (editor && JSON.stringify(editor.getJSON()) !== JSON.stringify(value)) {
      editor.commands.setContent(value, { emitUpdate: false })
    }
  }, [editor, value])

  const button = (name: string, active: boolean, action: () => void) => (
    <button key={name} type="button" aria-label={name} aria-pressed={active} onClick={action}
      className={`rounded px-2 py-1 text-xs font-semibold ${active ? 'bg-primary text-white' : 'bg-background text-foreground hover:bg-slate-100'}`}>{name}</button>
  )

  return (
    <div className="min-w-0 rounded-md border border-border">
      <p className="border-b border-border px-3 py-2 text-sm font-semibold">{label}</p>
      {editor && <div role="toolbar" aria-label={`${label} formatting`} className="flex flex-wrap gap-1 border-b border-border p-2">
        {button('Bold', editor.isActive('bold'), () => editor.chain().focus().toggleBold().run())}
        {button('Italic', editor.isActive('italic'), () => editor.chain().focus().toggleItalic().run())}
        {button('Heading', editor.isActive('heading', { level: 2 }), () => editor.chain().focus().toggleHeading({ level: 2 }).run())}
        {button('Bullet', editor.isActive('bulletList'), () => editor.chain().focus().toggleBulletList().run())}
        {button('Numbered', editor.isActive('orderedList'), () => editor.chain().focus().toggleOrderedList().run())}
        {button('Indent', false, () => {
          if (!editor.chain().focus().sinkListItem('listItem').run()) {
            const indent = Number(editor.getAttributes('paragraph').indent) || 0
            editor.chain().focus().updateAttributes('paragraph', { indent: Math.min(4, indent + 1) }).run()
          }
        })}
        {button('Outdent', false, () => {
          if (!editor.chain().focus().liftListItem('listItem').run()) {
            const indent = Number(editor.getAttributes('paragraph').indent) || 0
            editor.chain().focus().updateAttributes('paragraph', { indent: Math.max(0, indent - 1) }).run()
          }
        })}
      </div>}
      <EditorContent editor={editor} />
    </div>
  )
}

type Props = { content: EulaContent; onChange: (content: EulaContent) => void }

const EulaEditor = ({ content, onChange }: Props) => {
  const change = (index: number, language: 'id' | 'en', value: JSONContent) => {
    const sections = content.sections.map((section, position) =>
      position === index ? { ...section, [language]: value } : section)
    onChange({ sections })
  }
  return <div className="space-y-5">
    {content.sections.map((section, index) => (
      <div key={index} className="space-y-2 rounded-lg border border-border p-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Section {index + 1}</h3>
          {content.sections.length > 1 && <button type="button" onClick={() => onChange({ sections: content.sections.filter((_, position) => position !== index) })} className="text-sm text-red-700">Remove section</button>}
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <EulaEditorPane label="Bahasa Indonesia" value={section.id} onChange={value => change(index, 'id', value)} />
          <EulaEditorPane label="English" value={section.en} onChange={value => change(index, 'en', value)} />
        </div>
      </div>
    ))}
    <button type="button" onClick={() => onChange({ sections: [...content.sections, { id: emptyEulaDocument(), en: emptyEulaDocument() }] })}
      disabled={content.sections.length >= 30} className="rounded-md border border-border px-3 py-2 text-sm disabled:opacity-50">Add paired section</button>
  </div>
}

export default EulaEditor
