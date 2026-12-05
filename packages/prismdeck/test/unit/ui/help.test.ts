// @vitest-environment happy-dom
import { mountHelp } from '../../../src/runtime/ui/help.ts';

/** The key list mounted on a fresh root, opened from a focused button outside it. */
function setup() {
  const root = document.createElement('div');
  const opener = document.createElement('button');
  opener.textContent = 'Opener';
  document.body.replaceChildren(opener, root);
  const help = mountHelp(root);
  const dialog = root.querySelector('dialog');
  if (dialog === null) {
    throw new Error('the key list dialog is missing');
  }
  opener.focus();
  help.toggle();
  return { help, dialog, opener };
}

function keydown(target: EventTarget, key: string, shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

function closeButton(dialog: HTMLDialogElement): HTMLButtonElement {
  const button = dialog.querySelector('button');
  if (button === null) {
    throw new Error('the close button is missing');
  }
  return button;
}

test('opens as a modal dialog that lists the keys', () => {
  const { help, dialog } = setup();
  expect(help.open).toBe(true);
  expect(dialog.open).toBe(true);
  expect(dialog.getAttribute('aria-labelledby')).not.toBeNull();
  expect(dialog.querySelectorAll('kbd').length).toBeGreaterThan(9);
  expect(dialog.textContent).toContain('Home');
  expect(dialog.contains(document.activeElement)).toBe(true);
});

test('traps focus inside the dialog', () => {
  const { dialog } = setup();
  for (const shift of [false, true]) {
    const event = keydown(dialog, 'Tab', shift);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(closeButton(dialog));
  }
});

test('closes on Escape and returns focus', () => {
  const { help, dialog, opener } = setup();
  const event = keydown(dialog, 'Escape');
  expect(event.defaultPrevented).toBe(true);
  expect(help.open).toBe(false);
  expect(document.activeElement).toBe(opener);
});

test('closes on its button and returns focus', () => {
  const { help, dialog, opener } = setup();
  closeButton(dialog).click();
  expect(help.open).toBe(false);
  expect(document.activeElement).toBe(opener);
});

test('closes on a click outside its panel, not on a click inside it', () => {
  const { help, dialog, opener } = setup();
  dialog.querySelector('dl')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(help.open).toBe(true);

  dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(help.open).toBe(false);
  expect(document.activeElement).toBe(opener);
});

test('toggle closes an open list', () => {
  const { help, opener } = setup();
  help.toggle();
  expect(help.open).toBe(false);
  expect(document.activeElement).toBe(opener);
});
