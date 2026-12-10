import type { JSONContent } from '@tiptap/core'
import type { ReactNode } from 'react'
import type { EulaContent } from '../lib/eula-content'

const renderNode = (node: JSONContent, key: number): ReactNode => {
  const children = node.content?.map(renderNode)
  if (node.type === 'text') {
    let result: ReactNode = node.text
    if (node.marks?.some(mark => mark.type === 'bold')) result = <strong>{result}</strong>
    if (node.marks?.some(mark => mark.type === 'italic')) result = <em>{result}</em>
    return <span key={key}>{result}</span>
  }
  if (node.type === 'hardBreak') return <br key={key} />
  if (node.type === 'heading') {
    const className = 'mb-2 font-semibold leading-snug'
    if (node.attrs?.level === 1) return <h2 key={key} className={`${className} text-lg`}>{children}</h2>
    if (node.attrs?.level === 2) return <h3 key={key} className={`${className} text-base`}>{children}</h3>
    return <h4 key={key} className={className}>{children}</h4>
  }
  if (node.type === 'paragraph') return <p key={key} className="mb-2 min-h-[1em]" style={{ paddingLeft: `${Math.min(4, Number(node.attrs?.indent) || 0) * 1.5}rem` }}>{children}</p>
  if (node.type === 'bulletList') return <ul key={key} className="mb-2 list-disc space-y-1 pl-6">{children}</ul>
  if (node.type === 'orderedList') return <ol key={key} start={node.attrs?.start || 1} className="mb-2 list-decimal space-y-1 pl-6">{children}</ol>
  if (node.type === 'listItem') return <li key={key}>{children}</li>
  return <div key={key}>{children}</div>
}

const EulaFormatted = ({ content, language }: { content: EulaContent; language: 'id' | 'en' }) => (
  <div className="space-y-5">
    {content.sections.map((section, index) => (
      <div key={index} className="border-b border-black pb-4 last:border-0">
        <div lang={language} className="min-w-0 break-words">
          {section[language].content?.map(renderNode)}
        </div>
      </div>
    ))}
  </div>
)

export default EulaFormatted
