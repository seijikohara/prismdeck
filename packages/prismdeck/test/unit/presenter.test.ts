// @vitest-environment happy-dom
import { mountPresenter } from '../../src/runtime/index.ts';
import { PRESENTER_HEADING } from '../../src/runtime/presenter/index.ts';
import { makeDeck } from './deck/decks.ts';

test('shows the presenter heading in the root and clears the root on dispose', () => {
  const root = document.createElement('div');
  root.append(document.createElement('p'));
  document.body.replaceChildren(root);

  const handle = mountPresenter({
    deck: makeDeck([{ steps: 1 }, { steps: 2 }]),
    notes: { notes: ['<p>Note</p>', null] },
    root,
    view: window,
  });

  expect(root.children).toHaveLength(1);
  expect(root.querySelector('h1')?.textContent).toBe(PRESENTER_HEADING);
  handle.dispose();
  expect(root.childElementCount).toBe(0);
});
