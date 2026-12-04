// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopUpdateBanner, DesktopUpdateSettings } from '../src/components/DesktopUpdates';

afterEach(() => {
  cleanup();
  delete window.theiaElectron;
});

describe('desktop update controls', () => {
  it('leaves the update in Settings when its banner is dismissed', async () => {
    const download = vi.fn().mockResolvedValue(undefined);
    window.theiaElectron = {
      isElectron: true,
      platform: 'linux',
      updates: {
        status: async () => ({ status: { state: 'available', update: { version: '1.2.3' } }, checkAutomatically: true }),
        subscribe: () => () => {},
        check: vi.fn(),
        download,
        install: vi.fn(),
        setStartupCheck: vi.fn(),
      },
    };
    render(<><DesktopUpdateBanner /><DesktopUpdateSettings /></>);
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('complementary', { name: 'Theia update' })).toBeNull();
    expect(download).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Download and install on next launch' }));
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('only shows controls when the desktop backend is available', async () => {
    render(<><DesktopUpdateBanner /><DesktopUpdateSettings /></>);
    expect(screen.queryByRole('button', { name: 'Check for updates' })).toBeNull();
  });
});
