import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { parse } from 'yaml';

import { TEMPLATE_DIR } from '../src/scaffold.ts';

/** The frontmatter keys of the Agent Skills format (https://agentskills.io/specification). */
const ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'name',
  'description',
  'license',
  'compatibility',
  'metadata',
  'allowed-tools',
]);
const MAX_DESCRIPTION_LENGTH = 1024;
const MAX_BODY_LINES = 500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseFrontmatter(text: string): {
  readonly data: Record<string, unknown>;
  readonly body: string;
} {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (match === null) {
    throw new Error('expected a frontmatter block at the top of the file');
  }
  const data: unknown = parse(match[1] ?? '');
  if (!isRecord(data)) {
    throw new Error('expected the frontmatter to be a mapping');
  }
  return { data, body: match[2] ?? '' };
}

test('SKILL.md uses only allowed frontmatter keys within the limits', async () => {
  const { data, body } = parseFrontmatter(
    await readFile(join(TEMPLATE_DIR, '.claude/skills/prismdeck/SKILL.md'), 'utf8'),
  );
  expect(Object.keys(data).every((k) => ALLOWED_KEYS.has(k))).toBe(true);
  expect(data['name']).toBe('prismdeck');
  expect(data['name']).toMatch(/^[a-z0-9-]{1,64}$/);
  expect(data['license']).toBe('MIT');
  const description = data['description'];
  expect(typeof description).toBe('string');
  expect(String(description).length).toBeGreaterThan(0);
  expect(String(description).length).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
  expect(body.split('\n').length).toBeLessThan(MAX_BODY_LINES);
});

test('CLAUDE.md imports AGENTS.md', async () => {
  expect((await readFile(join(TEMPLATE_DIR, 'CLAUDE.md'), 'utf8')).trim()).toBe('@AGENTS.md');
});
