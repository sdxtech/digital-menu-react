import type { JSONContent } from '@tiptap/core'

export type EulaContent = {
  sections: Array<{ id: JSONContent; en: JSONContent }>
}

export const emptyEulaDocument = (): JSONContent => ({
  type: 'doc',
  content: [{ type: 'paragraph' }],
})

export const plainTextDocument = (text: string): JSONContent => ({
  type: 'doc',
  content: text.split('\n').map(line => ({
    type: 'paragraph',
    content: line ? [{ type: 'text', text: line }] : undefined,
  })),
})

export const blankEulaContent = (): EulaContent => ({
  sections: [{ id: emptyEulaDocument(), en: emptyEulaDocument() }],
})

export const eulaText = (content: EulaContent) =>
  content.sections.flatMap(section => [section.id, section.en])
    .map(doc => {
      const read = (node: JSONContent): string =>
        node.text ?? (node.content ?? []).map(read).join(node.type === 'doc' ? '\n' : '')
      return read(doc)
    })
    .join('\n\n')

const hasText = (node: JSONContent): boolean =>
  Boolean(node.text?.trim()) || Boolean(node.content?.some(hasText))

export const eulaIsComplete = (content: EulaContent) =>
  content.sections.length > 0 &&
  content.sections.every(section => hasText(section.id) && hasText(section.en))
