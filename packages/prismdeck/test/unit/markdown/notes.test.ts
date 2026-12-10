import { extractNotes, splitSteps, STEP_MARKER } from '../../../src/markdown/notes.ts';

test('takes the last comment as notes when only whitespace follows', () => {
  expect(extractNotes('# A\n<!-- one -->\ntext\n<!--\nsay this\n-->\n')).toEqual({
    body: '# A\n<!-- one -->\ntext\n',
    notes: 'say this',
  });
});

test('returns no notes when text follows the last comment', () => {
  expect(extractNotes('# A\n<!-- one -->\ntext\n')).toEqual({
    body: '# A\n<!-- one -->\ntext\n',
    notes: null,
  });
});

test('takes a comment that ends the last line of text as notes', () => {
  expect(extractNotes('# A <!-- say -->\n')).toEqual({ body: '# A ', notes: 'say' });
});

test('ignores <!-- inside an inline code span', () => {
  expect(extractNotes('# A\n\nType `<!--` to start.\n\n<!-- the note -->\n')).toEqual({
    body: '# A\n\nType `<!--` to start.\n\n',
    notes: 'the note',
  });
});

test('opens no multi-line comment where <!-- does not start a line', () => {
  expect(extractNotes('# A\ntext <!-- a\n-->\n').notes).toBeNull();
});

test('never treats the step marker as notes', () => {
  expect(extractNotes('# A\n<!-- step -->\n').notes).toBeNull();
  expect(extractNotes('# A\n<!-- step -->\n').body).toBe('# A\n<!-- step -->\n');
});

test('ignores a comment inside an unclosed fence at the end', () => {
  expect(extractNotes('```\n<!-- say -->\n').notes).toBeNull();
});

test('defines the step marker as a comment that says step', () => {
  expect(STEP_MARKER).toBe('<!-- step -->');
});

test('splits steps at marker lines only', () => {
  expect(splitSteps('a\n<!-- step -->\nb\n`<!-- step -->`\n')).toEqual([
    'a\n',
    'b\n`<!-- step -->`\n',
  ]);
});

test('splits steps after a line with <!-- inside an inline code span', () => {
  expect(splitSteps('a `<!--`\n<!-- step -->\nb\n')).toEqual(['a `<!--`\n', 'b\n']);
});

test('returns the whole body as one step without markers', () => {
  expect(splitSteps('a\nb\n')).toEqual(['a\nb\n']);
  expect(splitSteps('')).toEqual(['']);
});

test('ignores step markers inside fences', () => {
  expect(splitSteps('```\n<!-- step -->\n```\n')).toHaveLength(1);
});
