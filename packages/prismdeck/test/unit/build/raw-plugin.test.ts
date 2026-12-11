import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rawPlugin } from '../../../build/raw-plugin.ts';
import { removeTempDirectories, tempDirectory } from '../temp-directories.ts';

afterEach(async () => {
  await removeTempDirectories();
});

/** The plugin's `load` hook as a plain function of the module id. */
function loadOf(): (id: string) => Promise<unknown> {
  const { load } = rawPlugin();
  if (typeof load !== 'function') {
    throw new Error('the raw plugin has a load function');
  }
  return async (id) => Reflect.apply(load, {}, [id]);
}

test('loads a .wgsl?raw id as the file text, default-exported as a string', async () => {
  const directory = await tempDirectory('prismdeck-raw-');
  const file = join(directory, 'shader.wgsl');
  const source = '// a "quoted" line\n@fragment fn fs() {}\n';
  await writeFile(file, source);
  await expect(loadOf()(`${file}?raw`)).resolves.toBe(`export default ${JSON.stringify(source)};`);
});

test('leaves every other id to the other plugins', async () => {
  const load = loadOf();
  await expect(load('/src/shader.wgsl')).resolves.toBeNull();
  await expect(load('/src/style.css?raw')).resolves.toBeNull();
});
