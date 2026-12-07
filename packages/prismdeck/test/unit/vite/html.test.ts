import { audienceHtml, presenterHtml, PUBLIC_ICON } from '../../../src/vite/html.ts';
import { PUBLIC_PATHS } from '../../../src/vite/virtual.ts';

test('escapes the title and sets lang', () => {
  const html = audienceHtml({ title: '<A&B>', lang: 'ja' });
  expect(html).toContain('<html lang="ja">');
  expect(html).toContain('<title>&lt;A&amp;B&gt;</title>');
  expect(html).toContain('src="/@prismdeck/audience"');
});

test('escapes quotes in the lang attribute', () => {
  expect(audienceHtml({ title: 'T', lang: 'en" onload="x' })).toContain(
    '<html lang="en&quot; onload=&quot;x">',
  );
});

test('starts with the doctype and declares the charset and the viewport', () => {
  const html = audienceHtml({ title: 'T', lang: 'en' });
  expect(html.startsWith('<!doctype html>')).toBe(true);
  expect(html).toContain('<meta charset="utf-8">');
  expect(html).toContain('<meta name="viewport"');
});

test('loads the presenter entry on the presenter page with the deck title', () => {
  const html = presenterHtml({ title: 'Talk', lang: 'en' });
  expect(html).toContain(`src="${PUBLIC_PATHS.presenter}"`);
  expect(html).not.toContain(PUBLIC_PATHS.audience);
  expect(html).toMatch(/<title>[^<]*Talk[^<]*<\/title>/);
});

test('declares an empty icon, so the browser requests no /favicon.ico', () => {
  for (const html of [
    audienceHtml({ title: 'T', lang: 'en' }),
    presenterHtml({ title: 'T', lang: 'en' }),
  ]) {
    expect(html).toContain('<link rel="icon" href="data:,">');
  }
});

test('links the icon of the public directory when the options name it', () => {
  for (const html of [
    audienceHtml({ title: 'T', lang: 'en' }, { icon: PUBLIC_ICON }),
    presenterHtml({ title: 'T', lang: 'en' }, { icon: PUBLIC_ICON }),
  ]) {
    expect(html).toContain('<link rel="icon" href="/favicon.ico">');
    expect(html).not.toContain('data:,');
  }
});
