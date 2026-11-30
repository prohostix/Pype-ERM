// Builds a page tour and hover hints from what is actually on screen, so every page has them
// without hand-written text. Pages with their own guide (lib/pageGuides) use that instead.
// Because it reads the screen, it only ever mentions what this person can see.
import type { GuideStep, PageGuideContent } from '@/lib/pageGuides';

const clean = (text?: string | null) => (text || '').replace(/\s+/g, ' ').trim();
const visible = (el: Element) => el.getClientRects().length > 0 && (el as HTMLElement).offsetWidth > 0;
const all = <T extends HTMLElement = HTMLElement>(root: ParentNode, selector: string) =>
  Array.from(root.querySelectorAll<T>(selector)).filter(visible);

// What common actions do, matched against the words on a control
const ACTIONS: [RegExp, string][] = [
  [/how to use/i, 'Opens help and a demo for this page.'],
  [/^(\+ ?)?(add|new|create)\b/i, 'Opens a form to create a new record.'],
  [/export|download/i, 'Downloads the information as a file.'],
  [/import|upload/i, 'Adds information from a file on your device.'],
  [/refresh|reload|sync/i, 'Loads the latest information.'],
  [/^edit|update/i, 'Change the details and save them.'],
  [/delete|remove/i, 'Removes the record. Check before you confirm.'],
  [/approve|accept|verify|confirm/i, 'Confirms the record after you have checked it.'],
  [/reject|decline/i, 'Sends the record back or refuses it.'],
  [/save|submit/i, 'Saves what you entered.'],
  [/generate|build/i, 'Creates it from your choices.'],
  [/filter/i, 'Narrows the list to what you choose.'],
  [/clear|reset/i, 'Removes your choices and starts again.'],
  [/view|details|open|preview/i, 'Shows more information.'],
  [/assign|allocate/i, 'Gives it to a person or group.'],
  [/send|notify|share/i, 'Sends it to the people you choose.'],
  [/print/i, 'Prints the page or document.'],
  [/copy/i, 'Copies it so you can paste it elsewhere.'],
  [/cancel|close/i, 'Closes without saving.'],
  [/search/i, 'Finds records that match what you type.'],
  [/prev|back/i, 'Goes to the previous page or step.'],
  [/next/i, 'Goes to the next page or step.'],
  [/pay|collect|record/i, 'Records a payment or entry.'],
  [/schedule/i, 'Sets the date and time.'],
];

export const describeAction = (label: string) =>
  ACTIONS.find(([pattern]) => pattern.test(label))?.[1] ?? `Press it to use “${label}”.`;

const nameOf = (el: HTMLElement) =>
  clean(el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent).replace(/\s*\(?\d+\)?$/, '');

export const fieldName = (el: HTMLElement) => {
  const label = (el as HTMLInputElement).labels?.[0]
    || (el.parentElement?.querySelector(':scope > label') as HTMLElement | null)
    || (el.parentElement?.parentElement?.querySelector(':scope > label') as HTMLElement | null);
  return clean(label?.textContent || el.getAttribute('aria-label') || el.getAttribute('placeholder') || (el.getAttribute('role') === 'combobox' ? el.textContent : ''))
    .replace(/\s*\*$/, '');
};

const BIG = '[class*="text-2xl"], [class*="text-3xl"], [class*="text-4xl"]';

/** The summary card an element belongs to, with its label and figure */
export const statCard = (el: Element) => {
  const card = el.closest<HTMLElement>('button, [data-slot="card"], [class*="rounded-3xl"], [class*="rounded-2xl"]');
  if (!card || clean(card.textContent).length > 140) return null;
  const figure = Array.from(card.querySelectorAll<HTMLElement>(BIG)).find((n) => /^[^a-z]{0,6}[\d—-][\d,.]*\s*[%KLMCr]*$/i.test(clean(n.textContent)));
  if (!figure) return null;
  const label = clean(Array.from(card.querySelectorAll('p, span, h3, h4')).find((n) => n !== figure && /[a-z]{3}/i.test(n.textContent || ''))?.textContent);
  return label ? { card, label, value: clean(figure.textContent) } : null;
};

export const buildPageGuide = (root: HTMLElement, pageName: string, purpose?: string): PageGuideContent => {
  const steps: GuideStep[] = [];
  const used = new Set<Element>();
  const titles = new Set<string>();
  let count = 0;
  root.querySelectorAll('[data-tour^="auto-"]').forEach((el) => el.removeAttribute('data-tour'));

  const add = (el: HTMLElement | undefined, title: string, text: string, details?: string[]) => {
    if (!el || !title || titles.has(title)) return;
    titles.add(title);
    used.add(el);
    let target = el.getAttribute('data-tour');
    if (!target) el.setAttribute('data-tour', (target = `auto-${++count}`));
    steps.push({ title, text, details, demo: { target, optional: true } });
  };
  const within = (el: Element, selector: string) => Boolean(el.closest(selector));

  const heading = all(root, 'h1, h2')[0];
  const headingText = clean(heading?.textContent) || pageName;
  const about = clean(heading?.parentElement?.querySelector('p')?.textContent) || purpose || `The ${pageName} page.`;
  add(heading, headingText, about, purpose && purpose !== about ? [purpose] : undefined);

  // Summary figures
  const cards = new Set<HTMLElement>();
  all(root, BIG).forEach((n) => {
    const stat = statCard(n);
    if (!stat || cards.has(stat.card) || cards.size >= 10) return;
    cards.add(stat.card);
    add(stat.card, stat.label, `A summary figure: ${stat.label.toLowerCase()}. It shows ${stat.value} right now.`);
  });

  all(root, '[role="tablist"]').forEach((list, i) => {
    const names = all(list, '[role="tab"]').map(nameOf).filter(Boolean);
    add(list, i ? `More tabs (${i + 1})` : 'Tabs', 'Switch between the parts of this page.', names.map((n) => `${n}: shows the ${n.toLowerCase()} section.`));
  });

  all<HTMLInputElement>(root, 'input').filter((el) => /search/i.test(`${el.placeholder} ${el.type}`)).slice(0, 2)
    .forEach((el) => add(el, 'Search', el.placeholder ? `${el.placeholder.replace(/\.+$/, '')}. The list narrows to what matches.` : 'Type to find records.'));

  const controls = all(root, 'select, [role="combobox"], input:not([type="hidden"]):not([type="search"]), textarea')
    .filter((el) => !used.has(el) && !within(el, 'table') && !/search/i.test((el as HTMLInputElement).placeholder || ''));
  controls.slice(0, 20).forEach((el) => {
    const name = fieldName(el);
    if (!name) return;
    const type = (el as HTMLInputElement).type;
    const choice = el.tagName === 'SELECT' || el.getAttribute('role') === 'combobox';
    const text = choice ? 'Pick an option from this list.'
      : type === 'date' || type === 'month' ? 'Choose the date.'
      : type === 'file' ? 'Choose a file from your device.'
      : type === 'checkbox' || type === 'radio' ? 'Tick to turn this on.'
      : type === 'number' ? 'Enter a number.'
      : 'Type the value here.';
    add(el, name.slice(0, 60), text);
  });

  const table = all(root, 'table')[0];
  if (table) {
    const columns = all(table, 'thead th').map((th) => clean(th.textContent)).filter(Boolean);
    add(table, 'The list', 'Each row is one record.', columns.length ? [`Columns: ${columns.join(', ')}.`] : undefined);
    const row = all(table, 'tbody tr')[0];
    if (row) all(row, 'button, a[href]').slice(0, 6).forEach((b) => {
      const name = nameOf(b);
      if (name) add(b, `On a row: ${name.slice(0, 40)}`, describeAction(name));
      used.add(b);
    });
    all(table, 'button').forEach((b) => used.add(b));
  }

  // Buttons, once per label
  let buttons = 0;
  all(root, 'button, a[href]').forEach((b) => {
    if (used.has(b) || buttons >= 25 || within(b, '[role="tablist"], table, nav') || cards.has(b)) return;
    if (b.getAttribute('role') === 'tab' || b.getAttribute('role') === 'combobox' || b.hasAttribute('data-page-guide')) return;
    const name = nameOf(b);
    if (!name || name.length > 50 || /^\d+$/.test(name) || titles.has(name)) return;
    buttons++;
    add(b, name, describeAction(name));
  });

  const pager = all(root, 'nav[aria-label="Pagination"], [aria-label="pagination"]')[0]
    || all(root, 'span, p').find((n) => /^(page \d+ of \d+|showing \d)/i.test(clean(n.textContent)))?.parentElement || undefined;
  add(pager, 'More pages', 'The list is split into pages. Move between them here.');

  const empty = all(root, 'p, h3, h4').find((n) => /^no [\w ]{2,50}(found|yet|available)/i.test(clean(n.textContent)));
  add(empty, 'Nothing to show', 'This message appears when there is nothing to list yet, or nothing matches your filters.');

  return { title: `How to use ${headingText}`, purpose: purpose || about, steps };
};
