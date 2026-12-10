import { extractAssets, findUndrawable } from '../../../src/markdown/assets.ts';

test('replaces relative image sources with placeholders and keeps absolute ones', () => {
  const { html, assets } = extractAssets(
    '<img src="./a.png"><img src="/p.png"><img src="https://x.test/b.png">',
    0,
  );
  expect(assets).toEqual([{ placeholder: '__PRISMDECK_ASSET_0__', specifier: './a.png' }]);
  expect(html).toContain('src="__PRISMDECK_ASSET_0__"');
  expect(html).toContain('src="/p.png"');
  expect(html).toContain('src="https://x.test/b.png"');
});

test('numbers placeholders from the start index and reads every quote style', () => {
  const { html, assets } = extractAssets(
    `<img alt="a" src='../a.png'><img src=b.png data-src="./c.png"><img data-src="./d.png">`,
    3,
  );
  expect(assets).toEqual([
    { placeholder: '__PRISMDECK_ASSET_3__', specifier: '../a.png' },
    { placeholder: '__PRISMDECK_ASSET_4__', specifier: './b.png' },
  ]);
  expect(html).toBe(
    '<img alt="a" src="__PRISMDECK_ASSET_3__"><img src="__PRISMDECK_ASSET_4__" data-src="./c.png"><img data-src="./d.png">',
  );
});

test('decodes the percent-encoding of markdown-it in the specifiers', () => {
  const { html, assets } = extractAssets(
    '<img src="./%E7%94%BB%E5%83%8F.png"><img src="./my%20image.png"><img src="./100%.png">',
    0,
  );
  // `./100%.png` is no valid percent-encoding, so it stays as written.
  expect(assets.map((asset) => asset.specifier)).toEqual([
    './画像.png',
    './my image.png',
    './100%.png',
  ]);
  expect(html).toBe(
    '<img src="__PRISMDECK_ASSET_0__"><img src="__PRISMDECK_ASSET_1__"><img src="__PRISMDECK_ASSET_2__">',
  );
});

test('imports root-relative sources that name public files and reports the rest', () => {
  const publicFiles = new Set(['/ロゴ.svg', '/logo.svg']);
  const localFiles = new Set(['./a.png']);
  const { html, assets, missing, unresolved } = extractAssets(
    '<img src="/%E3%83%AD%E3%82%B4.svg"><img src="/logo.svg?v=2"><img src="/none.png"><img src="./a.png#x"><img src="./b.png">',
    0,
    { relative: (path) => localFiles.has(path), public: (path) => publicFiles.has(path) },
  );
  expect(assets).toEqual([
    { placeholder: '__PRISMDECK_ASSET_0__', specifier: '/ロゴ.svg' },
    { placeholder: '__PRISMDECK_ASSET_1__', specifier: '/logo.svg?v=2' },
    { placeholder: '__PRISMDECK_ASSET_2__', specifier: './a.png#x' },
    { placeholder: '__PRISMDECK_ASSET_3__', specifier: './b.png' },
  ]);
  expect(html).toContain('<img src="/none.png">');
  expect(missing).toEqual(['./b.png']);
  expect(unresolved).toEqual(['/none.png']);
});

test('leaves root-relative sources as written and reports nothing without a file check', () => {
  const { html, assets, missing, unresolved } = extractAssets('<img src="/logo.svg">', 0);
  expect({ html, assets, missing, unresolved }).toEqual({
    html: '<img src="/logo.svg">',
    assets: [],
    missing: [],
    unresolved: [],
  });
});

test('keeps data, protocol-relative and fragment sources', () => {
  const source = '<img src="data:image/png;base64,AA=="><img src="//x.test/a.png"><img src="#a">';
  expect(extractAssets(source, 0, { relative: () => false, public: () => false })).toEqual({
    html: source,
    assets: [],
    missing: [],
    unresolved: [],
  });
});

test('replaces each local srcset candidate and keeps its descriptor', () => {
  const { html, assets } = extractAssets(
    '<img srcset="./a.png 1x,./b.png   2x, https://x.test/c.png 3x , data:image/png;base64,AA== 4x" src="./a.png">',
    0,
  );
  expect(assets).toEqual([
    { placeholder: '__PRISMDECK_ASSET_0__', specifier: './a.png' },
    { placeholder: '__PRISMDECK_ASSET_1__', specifier: './a.png' },
    { placeholder: '__PRISMDECK_ASSET_2__', specifier: './b.png' },
  ]);
  expect(html).toBe(
    '<img srcset="__PRISMDECK_ASSET_1__ 1x,__PRISMDECK_ASSET_2__   2x, https://x.test/c.png 3x , data:image/png;base64,AA== 4x" src="__PRISMDECK_ASSET_0__">',
  );
});

test('reads srcset candidates in every quote style, with width descriptors and without any', () => {
  const { html, assets } = extractAssets(
    `<img srcset='./a.png 480w, ./b"c.png 800w, https://x.test/"d.png 960w'><img srcset=./d.png><img srcset="./e.png, ./f.png 2x">`,
    0,
  );
  expect(assets.map((asset) => asset.specifier)).toEqual([
    './a.png',
    './b"c.png',
    './d.png',
    './e.png',
    './f.png',
  ]);
  expect(html).toBe(
    '<img srcset="__PRISMDECK_ASSET_0__ 480w, __PRISMDECK_ASSET_1__ 800w, https://x.test/&quot;d.png 960w"><img srcset="__PRISMDECK_ASSET_2__"><img srcset="__PRISMDECK_ASSET_3__, __PRISMDECK_ASSET_4__ 2x">',
  );
});

test('replaces the srcset candidates of a <source> and keeps its src', () => {
  const { html, assets } = extractAssets(
    '<picture><source srcset="./a.webp" type="image/webp"><img src="./a.png"></picture><video><source src="./v.mp4"></video>',
    0,
  );
  expect(assets.map((asset) => asset.specifier)).toEqual(['./a.webp', './a.png']);
  expect(html).toBe(
    '<picture><source srcset="__PRISMDECK_ASSET_0__" type="image/webp"><img src="__PRISMDECK_ASSET_1__"></picture><video><source src="./v.mp4"></video>',
  );
});

test('checks srcset candidates like image sources', () => {
  const { html, assets, missing, unresolved } = extractAssets(
    '<img srcset="/logo.svg 1x, /none.png 2x, ./gone.png 3x">',
    0,
    { relative: () => false, public: (path) => path === '/logo.svg' },
  );
  expect(assets.map((asset) => asset.specifier)).toEqual(['/logo.svg', './gone.png']);
  expect(html).toBe(
    '<img srcset="__PRISMDECK_ASSET_0__ 1x, /none.png 2x, __PRISMDECK_ASSET_1__ 3x">',
  );
  expect(missing).toEqual(['./gone.png']);
  expect(unresolved).toEqual(['/none.png']);
});

test('flags content that HTML in Canvas does not draw', () => {
  expect(
    findUndrawable(
      '<img src="https://x.test/a.png"><iframe src="https://x.test"></iframe><div style="background:url(a.png)"></div><svg><use href="#a"/></svg>',
    ),
  ).toHaveLength(4);
});

test('describes each finding and flags SVG patterns', () => {
  expect(findUndrawable('<img src="//x.test/a.png"><svg><pattern id="p"></pattern></svg>')).toEqual(
    ['an <img> with the absolute URL "//x.test/a.png"', 'an SVG <pattern>'],
  );
});

test('accepts same-origin images, same-origin frames and escaped markup', () => {
  expect(
    findUndrawable(
      '<img src="/p.png"><img src="__PRISMDECK_ASSET_0__"><iframe src="./page.html"></iframe><code>&lt;use href="#a"/&gt; url(a.png)</code><span style="color:#fff">x</span>',
    ),
  ).toEqual([]);
});
