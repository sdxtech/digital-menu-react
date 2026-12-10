import { BadRequestException } from '@nestjs/common';

export type EulaNode = {
  type:
    | 'doc'
    | 'paragraph'
    | 'heading'
    | 'bulletList'
    | 'orderedList'
    | 'listItem'
    | 'text'
    | 'hardBreak';
  text?: string;
  attrs?: { level?: number; start?: number; indent?: number };
  marks?: Array<{ type: 'bold' | 'italic' }>;
  content?: EulaNode[];
};

export type EulaContent = {
  sections: Array<{ id: EulaNode; en: EulaNode }>;
};

const allowedChildren: Record<EulaNode['type'], EulaNode['type'][]> = {
  doc: ['paragraph', 'heading', 'bulletList', 'orderedList'],
  paragraph: ['text', 'hardBreak'],
  heading: ['text', 'hardBreak'],
  bulletList: ['listItem'],
  orderedList: ['listItem'],
  listItem: ['paragraph', 'bulletList', 'orderedList'],
  text: [],
  hardBreak: [],
};

export function validateEulaContent(input: unknown): EulaContent {
  let nodes = 0;
  let characters = 0;
  const invalid = (): never => {
    throw new BadRequestException('Invalid EULA formatting.');
  };
  const visit = (
    value: unknown,
    parent?: EulaNode['type'],
    depth = 0,
  ): EulaNode => {
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      depth > 12
    )
      invalid();
    const node = value as Record<string, unknown>;
    if (typeof node.type !== 'string' || !(node.type in allowedChildren))
      invalid();
    const type = node.type as EulaNode['type'];
    if (parent && !allowedChildren[parent].includes(type)) invalid();
    nodes += 1;
    if (nodes > 5000) invalid();
    if (type === 'text') {
      if (typeof node.text !== 'string' || !node.text) invalid();
      characters += (node.text as string).length;
      if (characters > 50000) invalid();
      if (
        node.marks !== undefined &&
        (!Array.isArray(node.marks) ||
          node.marks.some((mark: unknown) => {
            if (!mark || typeof mark !== 'object') return true;
            const type = (mark as Record<string, unknown>).type;
            return type !== 'bold' && type !== 'italic';
          }))
      )
        invalid();
      return {
        type,
        text: node.text as string,
        marks: (
          node.marks as Array<{ type: 'bold' | 'italic' }> | undefined
        )?.map((mark) => ({ type: mark.type })),
      };
    }
    if (node.marks !== undefined || node.text !== undefined) invalid();
    if (type === 'hardBreak') return { type };
    const attrs = node.attrs as Record<string, unknown> | undefined;
    if (
      type === 'heading' &&
      (!attrs || ![1, 2, 3].includes(attrs.level as number))
    )
      invalid();
    if (
      type === 'paragraph' &&
      attrs?.indent !== undefined &&
      (!Number.isInteger(attrs.indent) ||
        (attrs.indent as number) < 0 ||
        (attrs.indent as number) > 4)
    )
      invalid();
    if (
      type === 'orderedList' &&
      attrs?.start !== undefined &&
      (!Number.isInteger(attrs.start) ||
        (attrs.start as number) < 1 ||
        (attrs.start as number) > 999)
    )
      invalid();
    if (node.content !== undefined && !Array.isArray(node.content)) invalid();
    const content =
      (node.content as unknown[] | undefined)?.map((child) =>
        visit(child, type, depth + 1),
      ) ?? [];
    if (type === 'doc' && !content.length) invalid();
    return {
      type,
      ...(type === 'heading'
        ? { attrs: { level: attrs!.level as number } }
        : {}),
      ...(type === 'orderedList'
        ? { attrs: { start: (attrs?.start as number) ?? 1 } }
        : {}),
      ...(type === 'paragraph'
        ? { attrs: { indent: (attrs?.indent as number) ?? 0 } }
        : {}),
      content,
    };
  };
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid();
  const sections = (input as Record<string, unknown>).sections;
  if (!Array.isArray(sections) || !sections.length || sections.length > 30)
    invalid();
  const validated = (sections as unknown[]).map((section) => {
    if (!section || typeof section !== 'object' || Array.isArray(section))
      invalid();
    const pair = section as Record<string, unknown>;
    const beforeId = characters;
    const id = visit(pair.id);
    if (characters === beforeId) invalid();
    const beforeEn = characters;
    const en = visit(pair.en);
    if (characters === beforeEn) invalid();
    if (id.type !== 'doc' || en.type !== 'doc') invalid();
    return { id, en };
  });
  if (!characters) invalid();
  return { sections: validated };
}
