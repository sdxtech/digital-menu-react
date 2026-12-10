import { BadRequestException } from '@nestjs/common';
import { validateEulaContent } from './eula-content';

const document = (text: string) => ({
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text, marks: [{ type: 'bold' }] }],
    },
    {
      type: 'bulletList',
      content: [
        {
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'A point', marks: [{ type: 'italic' }] },
              ],
            },
          ],
        },
      ],
    },
  ],
});

describe('EULA structured content', () => {
  it('keeps paired sections and approved formatting', () => {
    const result = validateEulaContent({
      sections: [{ id: document('Pasal 1'), en: document('Section 1') }],
    });
    expect(result.sections[0].id.content?.[0].type).toBe('heading');
    expect(result.sections[0].en.content?.[1].type).toBe('bulletList');
  });

  it('rejects unsupported formatting', () => {
    expect(() =>
      validateEulaContent({
        sections: [
          {
            id: {
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    { type: 'text', text: 'Bad', marks: [{ type: 'link' }] },
                  ],
                },
              ],
            },
            en: document('English'),
          },
        ],
      }),
    ).toThrow(BadRequestException);
  });

  it('requires text in both languages of each section', () => {
    expect(() =>
      validateEulaContent({
        sections: [
          {
            id: document('Pasal 1'),
            en: { type: 'doc', content: [{ type: 'paragraph' }] },
          },
        ],
      }),
    ).toThrow(BadRequestException);
  });
});
