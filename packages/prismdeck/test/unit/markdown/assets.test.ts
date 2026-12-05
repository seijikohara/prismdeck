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

test('keeps data, protocol-relative and fragment sources', () => {
  const source = '<img src="data:image/png;base64,AA=="><img src="//x.test/a.png"><img src="#a">';
  expect(extractAssets(source, 0)).toEqual({ html: source, assets: [] });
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
