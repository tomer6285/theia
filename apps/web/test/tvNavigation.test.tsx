// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { directionalTarget, useTVNavigation } from '../src/tvNavigation';
import { useModal } from '@theia/ui';

afterEach(cleanup);
function place(element: HTMLElement, left: number, top: number) {
  const rect = { left, top, width: 100, height: 100, right: left + 100, bottom: top + 100 } as DOMRect;
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect);
  vi.spyOn(element, 'getClientRects').mockReturnValue([rect] as unknown as DOMRectList);
  return element;
}
it('moves across a row and to the closest card in the next row, including offscreen cards', () => {
  const cards = [place(document.createElement('button'), 0, 0), place(document.createElement('button'), 130, 0),
    place(document.createElement('button'), 110, 170), place(document.createElement('button'), 0, 340)];
  expect(directionalTarget(cards[0], cards, 'ArrowRight')).toBe(cards[1]);
  expect(directionalTarget(cards[1], cards, 'ArrowDown')).toBe(cards[2]);
  expect(directionalTarget(cards[2], cards, 'ArrowUp')).toBe(cards[1]);
  expect(directionalTarget(cards[0], cards, 'ArrowLeft')).toBeUndefined();
});
it('scopes navigation to a dialog and restores its opener on Back', () => {
  function Example() {
    useTVNavigation(true);
    const [open, setOpen] = React.useState(false);
    const ref = useModal(open, () => setOpen(false));
    return <><button onClick={() => setOpen(true)}>Title</button>{open && <div role="dialog" ref={ref}>
      <button>Episode one</button><button>Episode two</button></div>}</>;
  }
  render(<Example />);
  const title = place(screen.getByText('Title'), 0, 0);
  title.focus(); fireEvent.click(title);
  const first = place(screen.getByText('Episode one'), 0, 150);
  const second = place(screen.getByText('Episode two'), 130, 150);
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(second);
  fireEvent.keyDown(second, { key: 'BrowserBack' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(title);
});
