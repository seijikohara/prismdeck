import { glob, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BACKGROUND_IDS } from '../../../src/deck-data.ts';
import { PARTICLES_PROGRAMS } from '../../../src/runtime/effects/matter/particles.ts';
import { TRANSITION_PROGRAMS } from '../../../src/runtime/effects/transitions/transition.ts';
import { backgroundKey } from '../../../src/runtime/stage/webgpu/background.ts';
import { LDR_FORMAT } from '../../../src/runtime/stage/webgpu/textures.ts';

const SOURCE_DIRECTORY = join(import.meta.dirname, '../../../src');
/** The copyright line of the MIT notice of "Hash without Sine". */
const NOTICE = '// Copyright (c)2014 David Hoskins.';
/** The module-scope definitions of shared.wgsl, by name and pattern (global). */
const SHARED_DEFINITIONS = {
  TAU: /^const TAU\b/gm,
  LUMA: /^const LUMA\b/gm,
  OCTAVE: /^const OCTAVE\b/gm,
  hash12: /^fn hash12\(/gm,
  hash22: /^fn hash22\(/gm,
  pcgHash: /^fn pcgHash\(/gm,
  latticeHash: /^fn latticeHash\(/gm,
  notice: /^\/\/ Copyright \(c\)2014 David Hoskins\./gm,
} as const;

/** How many times each shared definition occurs in `code`. */
function sharedCounts(code: string): Record<string, number> {
  return Object.fromEntries(
    Object.entries(SHARED_DEFINITIONS).map(([name, pattern]) => [
      name,
      code.match(pattern)?.length ?? 0,
    ]),
  );
}

const ONCE_EACH = {
  TAU: 1,
  LUMA: 1,
  OCTAVE: 1,
  hash12: 1,
  hash22: 1,
  pcgHash: 1,
  latticeHash: 1,
  notice: 1,
};

test('every background, transition and particles program defines the shared constants and hashes once', () => {
  const programs = [
    ...BACKGROUND_IDS.map((id) => backgroundKey(id, LDR_FORMAT).program),
    ...Object.values(TRANSITION_PROGRAMS),
    ...Object.values(PARTICLES_PROGRAMS),
  ];
  expect(programs.map(({ label, code }) => ({ label, counts: sharedCounts(code) }))).toEqual(
    programs.map(({ label }) => ({ label, counts: ONCE_EACH })),
  );
});

test('one shader file carries the hash notice', async () => {
  const carriers: string[] = [];
  for await (const file of glob('**/*.wgsl', { cwd: SOURCE_DIRECTORY })) {
    const code = await readFile(join(SOURCE_DIRECTORY, file), 'utf8');
    if (code.includes(NOTICE)) {
      carriers.push(file);
    }
  }
  expect(carriers).toEqual(['runtime/stage/webgpu/shaders/shared.wgsl']);
});
