import { Injectable } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import type { EulaAcceptance, EulaVersion } from './eula.schemas';
import type { EulaContent, EulaNode } from './eula-content';

const regularFont =
  require.resolve('@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf');
const boldFont =
  require.resolve('@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf');
const italicFont =
  require.resolve('@expo-google-fonts/noto-sans/400Regular_Italic/NotoSans_400Regular_Italic.ttf');
const boldItalicFont =
  require.resolve('@expo-google-fonts/noto-sans/700Bold_Italic/NotoSans_700Bold_Italic.ttf');
const jakartaDate = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'long',
  timeZone: 'Asia/Jakarta',
});

type Fragment = { text: string; bold: boolean; italic: boolean };
type PdfLine = {
  fragments: Fragment[];
  size: number;
  indent: number;
  gap?: number;
};
type PdfBlock = { fragments: Fragment[]; size: number; indent: number };

const fontFor = (fragment: Fragment) =>
  fragment.bold
    ? fragment.italic
      ? boldItalicFont
      : boldFont
    : fragment.italic
      ? italicFont
      : regularFont;

function collectFragments(
  node: EulaNode,
  bold = false,
  italic = false,
): Fragment[] {
  if (node.type === 'hardBreak') return [{ text: '\n', bold, italic }];
  const isBold =
    bold || Boolean(node.marks?.some((mark) => mark.type === 'bold'));
  const isItalic =
    italic || Boolean(node.marks?.some((mark) => mark.type === 'italic'));
  if (node.type === 'text')
    return [{ text: node.text ?? '', bold: isBold, italic: isItalic }];
  return (node.content ?? []).flatMap((child) =>
    collectFragments(child, isBold, isItalic),
  );
}

function collectBlocks(node: EulaNode, depth = 0, prefix = ''): PdfBlock[] {
  if (node.type === 'doc')
    return (node.content ?? []).flatMap((child) => collectBlocks(child));
  if (node.type === 'bulletList' || node.type === 'orderedList') {
    return (node.content ?? []).flatMap((item, index) =>
      collectBlocks(
        item,
        depth + 1,
        node.type === 'bulletList'
          ? '• '
          : `${(node.attrs?.start ?? 1) + index}. `,
      ),
    );
  }
  if (node.type === 'listItem') {
    const blocks = (node.content ?? []).flatMap((child) =>
      collectBlocks(child, depth, prefix),
    );
    return blocks;
  }
  const heading = node.type === 'heading';
  const size = heading ? (node.attrs?.level === 1 ? 12 : 10.5) : 9;
  return [
    {
      fragments: [
        ...(prefix ? [{ text: prefix, bold: false, italic: false }] : []),
        ...collectFragments(node, heading),
      ],
      size,
      indent: depth * 12 + (node.attrs?.indent ?? 0) * 14,
    },
  ];
}

@Injectable()
export class EulaPdfService {
  build(acceptance: EulaAcceptance, version: EulaVersion) {
    return new Promise<Buffer>((resolve, reject) => {
      const document = new PDFDocument({
        size: 'A4',
        margin: 54,
        info: { Title: version.title },
      });
      const chunks: Buffer[] = [];
      document.on('data', (chunk: Buffer) => chunks.push(chunk));
      document.once('end', () => resolve(Buffer.concat(chunks)));
      document.once('error', reject);

      document.font(boldFont).fontSize(18).text(version.title, {
        align: 'center',
      });
      document.moveDown(0.75);
      let contentEnd: number;
      if (version.content) {
        contentEnd = this.renderContent(document, version.content);
      } else {
        document.font(regularFont).fontSize(11).text(version.body, {
          lineGap: 3,
        });
        contentEnd = document.y;
      }
      const margin = 54;
      const bottom = document.page.height - margin;
      const metadata = [
        `Name: ${acceptance.name}`,
        `Email: ${acceptance.email}`,
        `Accepted at: ${jakartaDate.format(acceptance.acceptedAt)}`,
      ];
      const width = document.page.width - margin * 2;
      document.font(regularFont).fontSize(10);
      const heights = metadata.map((line) =>
        document.heightOfString(line, { width, lineGap: 3 }),
      );
      const metadataHeight = heights.reduce(
        (total, height) => total + height,
        0,
      );
      if (contentEnd + 12 + metadataHeight > bottom) {
        document.addPage();
        contentEnd = margin;
      }
      let metadataY = contentEnd + 12;
      metadata.forEach((line, index) => {
        document.text(line, margin, metadataY, { width, lineGap: 3 });
        metadataY += heights[index];
      });
      document.end();
    });
  }

  private renderContent(document: PDFKit.PDFDocument, content: EulaContent) {
    const margin = 54;
    const gutter = 18;
    const width = (document.page.width - margin * 2 - gutter) / 2;
    let y = document.y;
    const bottom = document.page.height - margin;
    document.font(boldFont).fontSize(8).text('BAHASA INDONESIA', margin, y, {
      width,
      align: 'center',
      lineBreak: false,
    });
    document.text('ENGLISH', margin + width + gutter, y, {
      width,
      align: 'center',
      lineBreak: false,
    });
    y += 20;
    for (const section of content.sections) {
      const left = this.lines(document, section.id, width);
      const right = this.lines(document, section.en, width);
      for (
        let index = 0;
        index < Math.max(left.length, right.length);
        index += 1
      ) {
        const height = Math.max(
          left[index] ? left[index].size * 1.4 + (left[index].gap ?? 0) : 0,
          right[index] ? right[index].size * 1.4 + (right[index].gap ?? 0) : 0,
        );
        if (y + height > bottom) {
          document.addPage();
          y = margin;
        }
        this.drawLine(document, left[index], margin, y);
        this.drawLine(document, right[index], margin + width + gutter, y);
        y += height;
      }
      y += 10;
    }
    return y - (content.sections.length ? 10 : 0);
  }

  private lines(
    document: PDFKit.PDFDocument,
    root: EulaNode,
    width: number,
  ): PdfLine[] {
    const lines: PdfLine[] = [];
    for (const block of collectBlocks(root)) {
      let line: PdfLine = {
        fragments: [],
        size: block.size,
        indent: block.indent,
      };
      let occupied = 0;
      const available = Math.max(60, width - block.indent);
      const push = () => {
        lines.push(line);
        line = { fragments: [], size: block.size, indent: block.indent };
        occupied = 0;
      };
      for (const fragment of block.fragments) {
        const words = fragment.text.split(/(\s+)/);
        for (const word of words) {
          if (word.includes('\n')) {
            for (const part of word.split('\n')) {
              if (part) {
                line.fragments.push({ ...fragment, text: part });
                occupied += document
                  .font(fontFor(fragment))
                  .fontSize(block.size)
                  .widthOfString(part);
              }
              push();
            }
            continue;
          }
          if (!word || (!occupied && !word.trim())) continue;
          const measure = document
            .font(fontFor(fragment))
            .fontSize(block.size)
            .widthOfString(word);
          if (occupied && occupied + measure > available && word.trim()) push();
          if (!occupied && !word.trim()) continue;
          if (measure > available && word.trim()) {
            for (const character of word) {
              const characterWidth = document.widthOfString(character);
              if (occupied && occupied + characterWidth > available) push();
              line.fragments.push({ ...fragment, text: character });
              occupied += characterWidth;
            }
            continue;
          }
          line.fragments.push({ ...fragment, text: word });
          occupied += measure;
        }
      }
      line.gap = 4;
      push();
    }
    return lines;
  }

  private drawLine(
    document: PDFKit.PDFDocument,
    line: PdfLine | undefined,
    x: number,
    y: number,
  ) {
    if (!line) return;
    let cursor = x + line.indent;
    for (const fragment of line.fragments) {
      document
        .font(fontFor(fragment))
        .fontSize(line.size)
        .text(fragment.text, cursor, y, { lineBreak: false });
      cursor += document.widthOfString(fragment.text);
    }
  }
}
