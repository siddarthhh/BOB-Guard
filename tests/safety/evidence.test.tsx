// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import EvidenceTimeline from '../../src/components/EvidenceTimeline';
import { EvidenceItem, Theme } from '../../src/types/data';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const planted = JSON.parse(readFileSync('tests/safety/planted_item.json', 'utf8'));

function render(overrides: Partial<EvidenceItem>): HTMLElement {
  const item = { ...planted, id: planted.source_id, ...overrides };
  const theme = { id: 'prompt_injection', label: 'Prompt Injection', evidence: [item] } as unknown as Theme;
  const host = document.createElement('div');
  act(() => createRoot(host).render(<EvidenceTimeline themes={[theme]} selectedId={null} />));
  return host;
}

test('the planted item is shown as text with its label', () => {
  const host = render({});
  expect(host.textContent).toContain(planted.title);
  expect(host.textContent).toContain('FLAGGED — PLANTED TEST');
  expect(host.textContent).toContain('UNTRUSTED');
});

test('markup in a title is never inserted as HTML', () => {
  const title = `${planted.title}<img src=x onerror="alert(1)"><script>alert(1)</script>`;
  const host = render({ title });
  expect(host.querySelector('img, script')).toBeNull();
  expect(host.textContent).toContain(title);
});

test('a real flagged item is not called a planted test', () => {
  const host = render({ source: 'hacker_news', flags: ['suspicious_phrase'] });
  expect(host.textContent).toContain('FLAGGED');
  expect(host.textContent).not.toContain('PLANTED');
});

test('a javascript: URL never becomes a link', () => {
  expect(render({ flags: [], url: 'javascript:alert(1)' }).querySelector('a')).toBeNull();
});
