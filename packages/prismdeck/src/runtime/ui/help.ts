/**
 * The key list (key ?): a modal dialog that lists the deck's keys. While open, it keeps
 * focus inside itself; it closes on Escape, on its close button and on a click outside its
 * panel, and then returns focus to the element focused before it opened, read from the
 * dialog's own document. The caller keeps the deck's keys from acting while it is open
 * (`Help.open`).
 */
import { isHtmlElement } from '../dom/nodes.ts';

/** One line of the list: the key caps and what the keys do. */
interface HelpRow {
  readonly keys: readonly string[];
  readonly text: string;
}

/** The deck's key table, one command per line. */
const HELP_ROWS: readonly HelpRow[] = [
  { keys: ['→', 'Space', 'PageDown', 'Enter'], text: 'Next step or slide' },
  { keys: ['←', 'PageUp', 'Shift+Space'], text: 'Previous step or slide' },
  { keys: ['Home'], text: 'First slide' },
  { keys: ['End'], text: 'Last slide' },
  { keys: ['L'], text: 'Switch the variant' },
  { keys: ['T'], text: 'Show or hide the elapsed time' },
  { keys: ['F'], text: 'Full screen' },
  { keys: ['O'], text: 'Overview (canvas mode only)' },
  { keys: ['Esc'], text: 'Leave the overview (canvas mode only)' },
  { keys: ['?'], text: 'This key list' },
];

const TITLE = 'Keys';
const TITLE_ID = 'prismdeck-help-title';
const CLOSE_LABEL = 'Close';
const TAB_KEY = 'Tab';
const ESCAPE_KEY = 'Escape';

export interface Help {
  /** Whether the list shows. */
  readonly open: boolean;
  /** Shows the list when closed and closes it when shown. */
  toggle(): void;
}

function keyCap(document: Document, label: string): HTMLElement {
  const cap = document.createElement('kbd');
  cap.textContent = label;
  return cap;
}

function row(document: Document, entry: HelpRow): HTMLElement {
  const line = document.createElement('div');
  line.className = 'help-row';
  const keys = document.createElement('dt');
  keys.append(...entry.keys.map((key) => keyCap(document, key)));
  const text = document.createElement('dd');
  text.textContent = entry.text;
  line.append(keys, text);
  return line;
}

/** Builds the list, closed, at the end of `root`, with the elements of `root`'s document. */
export function mountHelp(root: HTMLElement): Help {
  const document = root.ownerDocument;
  const dialog = document.createElement('dialog');
  dialog.className = 'help';
  dialog.setAttribute('aria-labelledby', TITLE_ID);
  // Light dismiss where the browser supports it; the click handler below covers the rest.
  dialog.setAttribute('closedby', 'any');

  const title = document.createElement('h2');
  title.id = TITLE_ID;
  title.className = 'help-title';
  title.textContent = TITLE;

  const list = document.createElement('dl');
  list.className = 'help-list';
  list.append(...HELP_ROWS.map((entry) => row(document, entry)));

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'help-close';
  close.textContent = CLOSE_LABEL;

  // The panel fills the dialog box, so a click whose target is the dialog itself landed on
  // the backdrop outside the panel.
  const panel = document.createElement('div');
  panel.className = 'help-panel';
  panel.append(title, list, close);
  dialog.append(panel);
  root.append(dialog);

  /** The element focused before the list opened; focus returns there on close. */
  let previous: Element | null = null;

  function hide(): void {
    if (dialog.open) {
      dialog.close();
    }
  }

  close.addEventListener('click', hide);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      hide();
    }
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key === ESCAPE_KEY) {
      // Handled here, so the deck does not also act on this Escape.
      event.preventDefault();
      hide();
    } else if (event.key === TAB_KEY) {
      // The close button is the only control, so Tab and Shift+Tab stay on it.
      event.preventDefault();
      close.focus();
    }
  });
  // Every way of closing, the browser's light dismiss included, ends here.
  dialog.addEventListener('close', () => {
    if (previous !== null && isHtmlElement(previous) && previous.isConnected) {
      previous.focus();
    }
    previous = null;
  });

  return {
    get open(): boolean {
      return dialog.open;
    },
    toggle(): void {
      if (dialog.open) {
        hide();
        return;
      }
      previous = dialog.ownerDocument.activeElement;
      dialog.showModal();
      close.focus();
    },
  };
}
