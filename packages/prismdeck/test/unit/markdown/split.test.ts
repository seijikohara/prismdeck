import { splitSlides, SlidesSyntaxError } from '../../../src/markdown/split.ts';

function catchError(run: () => unknown): SlidesSyntaxError {
  try {
    run();
  } catch (error) {
    if (error instanceof SlidesSyntaxError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected a SlidesSyntaxError, but nothing was thrown');
}

test('reads the headmatter and separates slides at ---', () => {
  const { headmatter, slides } = splitSlides(
    '---\ntitle: A\n---\n# One\n---\n# Two\n',
    'slides.md',
  );
  expect(headmatter).toEqual({ title: 'A' });
  expect(slides.map((s) => s.body.trim())).toEqual(['# One', '# Two']);
});

test('gives the first slide the headmatter as its frontmatter', () => {
  const { headmatter, slides } = splitSlides('---\ntitle: A\n---\n# One\n', 'slides.md');
  expect(slides[0]?.frontmatter).toEqual(headmatter);
});

test('flags the first slide, and only that slide, as the one that carries the headmatter', () => {
  const withHeadmatter = splitSlides('---\ntitle: A\n---\n# One\n---\n# Two\n', 'slides.md');
  expect(withHeadmatter.slides.map((s) => s.headmatter)).toEqual([true, false]);
  const withoutHeadmatter = splitSlides('# One\n---\nlayout: end\n---\n# Two\n', 'slides.md');
  expect(withoutHeadmatter.slides.map((s) => s.headmatter)).toEqual([true, false]);
});

test('flags no slide when the slide after the headmatter is dropped', () => {
  const { slides } = splitSlides('---\ntitle: A\n---\n\n---\n# Two\n', 'slides.md');
  expect(slides.map((s) => [s.body, s.headmatter])).toEqual([['# Two\n', false]]);
});

test('reads a headmatter that starts with a blank line', () => {
  const { headmatter, slides } = splitSlides('---\n\ntitle: A\n---\n# One\n', 'slides.md');
  expect(headmatter).toEqual({ title: 'A' });
  expect(slides.map((s) => s.body)).toEqual(['# One\n']);
});

test('reads a headmatter that starts with a YAML comment', () => {
  const { headmatter, slides } = splitSlides(
    '---\n# deck settings\ntitle: A\n---\n# One\n',
    'slides.md',
  );
  expect(headmatter).toEqual({ title: 'A' });
  expect(slides.map((s) => s.body)).toEqual(['# One\n']);
});

test('returns an empty headmatter when the file does not start with ---', () => {
  const { headmatter, slides } = splitSlides('# One\n---\n# Two\n', 'slides.md');
  expect(headmatter).toEqual({});
  expect(slides[0]?.frontmatter).toEqual({});
  expect(slides).toHaveLength(2);
});

test('reads YAML right after a separator when the next line is a key', () => {
  const { slides } = splitSlides('# One\n---\nlayout: end\n---\n# Two\n', 'slides.md');
  expect(slides[1]?.frontmatter).toEqual({ layout: 'end' });
  expect(slides[1]?.body).toBe('# Two\n');
});

test('reads a line after a separator as body when it is not a key', () => {
  const { slides } = splitSlides('# One\n---\nPlain text: here\n', 'slides.md');
  expect(slides[1]?.frontmatter).toEqual({});
  expect(slides[1]?.body).toBe('Plain text: here\n');
});

test('reads a key line as body when no closing --- follows it', () => {
  const { slides } = splitSlides('# One\n---\nlayout: end\n', 'slides.md');
  expect(slides[1]?.frontmatter).toEqual({});
  expect(slides[1]?.body).toBe('layout: end\n');
});

test('does not split inside fences of three or more backticks or tildes, or inside comments', () => {
  const src = '# One\n````md\n---\n````\n~~~\n---\n~~~\n<!--\n---\n-->\n';
  expect(splitSlides(src, 'slides.md').slides).toHaveLength(1);
});

test('keeps a fence open until a closing fence of the same character and enough length', () => {
  const src = '# One\n````\n```\n---\n~~~~\n---\n````\n---\n# Two\n';
  const { slides } = splitSlides(src, 'slides.md');
  expect(slides).toHaveLength(2);
  expect(slides[1]?.body).toBe('# Two\n');
});

test('splits again after a comment closes on the line it opens', () => {
  const { slides } = splitSlides('# One <!-- a -->\n---\n# Two\n', 'slides.md');
  expect(slides).toHaveLength(2);
});

test('opens no comment at <!-- inside an inline code span', () => {
  const { slides } = splitSlides(
    '# One\n\nType `<!--` to open a comment.\n---\n# Two\n',
    'slides.md',
  );
  expect(slides.map((s) => s.body.trim())).toEqual([
    '# One\n\nType `<!--` to open a comment.',
    '# Two',
  ]);
});

test('opens a multi-line comment only where <!-- starts a line', () => {
  expect(splitSlides('# One\ntext <!-- a\n---\n# Two\n', 'f').slides).toHaveLength(2);
  expect(splitSlides('# One\n   <!-- a\n---\n-->\n', 'f').slides).toHaveLength(1);
  expect(splitSlides('# One\n    <!-- a\n---\n# Two\n', 'f').slides).toHaveLength(2);
});

test('records the 1-based line of each slide', () => {
  const { slides } = splitSlides('# One\n---\n# Two', 'slides.md');
  expect(slides.map((s) => s.line)).toEqual([1, 3]);
});

test('records line 2 for the first slide when the file has a headmatter', () => {
  const { slides } = splitSlides('---\ntitle: A\n---\n# One\n---\n# Two\n', 'slides.md');
  expect(slides.map((s) => s.line)).toEqual([2, 6]);
});

test('records line 1 for the first slide when the file has no headmatter', () => {
  const { slides } = splitSlides(
    '# A\n---\nlayout: end\neffect: particles\n---\nbye\n',
    'slides.md',
  );
  expect(slides[0]?.line).toBe(1);
});

test('records the first frontmatter line for slides with frontmatter', () => {
  const { slides } = splitSlides(
    '# A\n---\nlayout: wide\n---\nb\n---\nefect: x\n---\nc\n',
    'slides.md',
  );
  expect(slides[1]?.line).toBe(3);
  expect(slides[2]?.line).toBe(7);
});

test('records the first frontmatter line for a slide with several frontmatter keys', () => {
  const { slides } = splitSlides(
    '# A\n---\nlayout: end\neffect: particles\n---\nbye\n',
    'slides.md',
  );
  expect(slides[1]?.line).toBe(3);
});

test('keeps the source text of each slide with its frontmatter and notes', () => {
  const { slides } = splitSlides(
    '# One\n---\nlayout: end\n---\n# Two\n<!-- say -->\n',
    'slides.md',
  );
  expect(slides[0]?.source).toBe('# One\n');
  expect(slides[1]?.source).toBe('layout: end\n---\n# Two\n<!-- say -->\n');
});

test('keeps the headmatter in the source text of the first slide', () => {
  const { slides } = splitSlides('---\ntitle: A\n---\n# One\n', 'slides.md');
  expect(slides[0]?.source).toBe('title: A\n---\n# One\n');
});

test('splits CRLF and BOM sources like LF sources', () => {
  const lf = splitSlides('---\ntitle: A\n---\n# One\n---\n# Two\n', 'f');
  expect(splitSlides('\uFEFF---\r\ntitle: A\r\n---\r\n# One\r\n---\r\n# Two\r\n', 'f')).toEqual(lf);
});

test('reads the headmatter after leading blank lines and a byte order mark', () => {
  const { headmatter, slides } = splitSlides(
    '\uFEFF\n  \n---\nlang: ja\n---\n# One\n---\n# Two\n',
    'slides.md',
  );
  expect(headmatter).toEqual({ lang: 'ja' });
  expect(slides.map((s) => s.body)).toEqual(['# One\n', '# Two\n']);
  expect(slides.map((s) => s.line)).toEqual([4, 8]);
});

test('reports a headmatter YAML error after leading blank lines with its file line', () => {
  const error = catchError(() => splitSlides('\n\n---\ntitle: A\nlang: [\n---\n# One\n', 'f'));
  expect(error).toMatchObject({ file: 'f', line: 5 });
});

test('ignores a trailing separator', () => {
  expect(splitSlides('# One\n---\n', 'f').slides).toHaveLength(1);
});

test('drops a whitespace-only slide without frontmatter between two slides', () => {
  const { slides } = splitSlides('# One\n---\n\n  \n---\n# Two\n', 'f');
  expect(slides.map((s) => s.body.trim())).toEqual(['# One', '# Two']);
});

test('keeps a slide with frontmatter and an empty body', () => {
  const { slides } = splitSlides('# One\n---\nlayout: end\n---\n', 'f');
  expect(slides).toHaveLength(2);
  expect(slides[1]?.frontmatter).toEqual({ layout: 'end' });
  expect(slides[1]?.body).toBe('');
});

test('rejects a deck without slides', () => {
  expect(() => splitSlides('---\ntitle: A\n---\n', 'slides.md')).toThrow(
    'slides.md contains no slides',
  );
});

test('rejects an empty file as a deck without slides', () => {
  const error = catchError(() => splitSlides('  \n', 'slides.md'));
  expect(error).toMatchObject({ file: 'slides.md', line: 1 });
  expect(error.message).toBe('slides.md contains no slides');
});

test('reports YAML errors with file and line', () => {
  const error = catchError(() => splitSlides('# One\n---\nlayout: [\n---\n', 'slides.md'));
  expect(error).toBeInstanceOf(SlidesSyntaxError);
  expect(error).toMatchObject({ file: 'slides.md', line: 3 });
  expect(error.message).toMatch(/^slides\.md:3: /);
});

test('reports a YAML error on a later frontmatter line with that line', () => {
  const error = catchError(() =>
    splitSlides('# One\n---\nlayout: end\nlayout: cover\n---\n# Two\n', 'slides.md'),
  );
  expect(error).toMatchObject({ file: 'slides.md', line: 4 });
});

test('reports a YAML error at the end of the frontmatter on its last line', () => {
  const error = catchError(() =>
    splitSlides('# One\n---\nlayout: end\ntitle: "Two\n\n---\n# Two\n', 'slides.md'),
  );
  expect(error).toMatchObject({ file: 'slides.md', line: 4 });
});

test('rejects frontmatter that is not a YAML mapping', () => {
  const error = catchError(() => splitSlides('# One\n---\nlayout:end\n---\n# Two\n', 'slides.md'));
  expect(error).toMatchObject({ file: 'slides.md', line: 3 });
  expect(error.message).toBe('slides.md:3: the frontmatter must be a YAML mapping');
});
