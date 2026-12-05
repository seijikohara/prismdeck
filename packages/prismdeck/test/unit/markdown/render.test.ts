import {
  collectFenceLanguages,
  createMarkdownRenderer,
  firstHeadingText,
  type MarkdownRenderer,
} from '../../../src/markdown/render.ts';

function renderer(langs: readonly string[] = []): Promise<MarkdownRenderer> {
  return createMarkdownRenderer({ codeTheme: 'github-dark', langs });
}

test('passes raw HTML through', async () => {
  expect((await renderer()).renderBlock('<div class="x">a</div>')).toContain(
    '<div class="x">a</div>',
  );
});

test('does not turn bare URLs into links', async () => {
  expect((await renderer()).renderBlock('see https://x.test/page')).not.toContain('<a ');
});

test('highlights code at build time with line highlights', async () => {
  const html = (await renderer(['ts'])).renderBlock('```ts {1,3-4}\na\nb\nc\nd\n```');
  expect(html).toContain('class="shiki');
  expect(html.match(/class="line highlighted/g)).toHaveLength(3);
});

test('applies the diff, highlight and focus notations', async () => {
  const html = (await renderer(['ts'])).renderBlock(
    '```ts\nconst a = 1 // [!code ++]\nconst b = 2 // [!code --]\nconst c = 3 // [!code highlight]\nconst d = 4 // [!code focus]\n```',
  );
  expect(html).toContain('class="line diff add"');
  expect(html).toContain('class="line diff remove"');
  expect(html).toContain('class="line highlighted"');
  expect(html).toContain('class="line focused"');
  expect(html).not.toContain('[!code');
});

test('renders an unknown language as plain text', async () => {
  const markdown = '```nolang\nx\n```';
  const langs = collectFenceLanguages([markdown]);
  expect(langs).toEqual(['nolang']);
  const html = (await renderer(langs)).renderBlock(markdown);
  expect(html).toContain('class="shiki');
  expect(html).toContain('>x<');
});

test('renders *** as a horizontal rule', async () => {
  expect((await renderer()).renderBlock('a\n\n***\n')).toContain('<hr>');
});

test('renders inline Markdown without a paragraph', async () => {
  expect((await renderer()).renderInline('Small *batches*')).toBe('Small <em>batches</em>');
});

test('collects each fence language once, in order of first use', () => {
  expect(
    collectFenceLanguages([
      '```ts {1}\na\n```\n\n~~~css\nb\n~~~',
      '```\nplain\n```\n\n```ts\nc\n```\n\n- item\n\n  ```js\n  d\n  ```',
    ]),
  ).toEqual(['ts', 'css', 'js']);
});

test('reads the plain text of the first heading', () => {
  expect(firstHeadingText('intro\n\n## Ship *small* `diffs`\n\n# Later')).toBe('Ship small diffs');
  expect(firstHeadingText('```md\n# not a heading\n```\ntext')).toBeNull();
  expect(firstHeadingText('#\n\ntext')).toBeNull();
});
