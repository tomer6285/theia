// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { theiaStore } from '@theia/core';
import { SettingsView } from '../src/components/SettingsView';

beforeEach(() => { theiaStore.getState().updateSettings({ autoPlayNext: true, proxyUrl: '', hideResultsWithoutPosters: false, experimentalSports: false }); });
afterEach(() => cleanup());
it('saves playback switches immediately and keeps advanced controls out of the default section', () => {
  render(<SettingsView />);
  expect(screen.queryByRole('switch', { name: 'Resume playback' })).toBeNull();
  expect(screen.queryByText('Playback providers')).toBeNull();
  expect(screen.queryByLabelText('Playback proxy address')).toBeNull();
  expect(screen.queryByRole('switch', { name: 'Sports Replays tab' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Playback' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Autoplay next episode' }));
  expect(theiaStore.getState().settings.autoPlayNext).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Advanced / Experimental' }));
  fireEvent.click(screen.getByRole('button', { name: 'Playback' }));
  expect(screen.getByRole('switch', { name: 'Autoplay next episode' }).getAttribute('aria-checked')).toBe('false');
});
it('validates the proxy separately without blocking other preferences', () => {
  render(<SettingsView />);
  fireEvent.click(screen.getByRole('button', { name: 'Advanced / Experimental' }));
  fireEvent.change(screen.getByLabelText('Playback proxy address'), { target: { value: 'ftp://example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save proxy' }));
  expect(screen.getByRole('alert').textContent).toContain('HTTP(S)');
  expect(theiaStore.getState().settings.proxyUrl).toBe('');
  fireEvent.click(screen.getByRole('switch', { name: 'Sports Replays tab' }));
  expect(theiaStore.getState().settings.experimentalSports).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Playback' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Hide results without posters' }));
  expect(theiaStore.getState().settings.hideResultsWithoutPosters).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Advanced / Experimental' }));
  fireEvent.change(screen.getByLabelText('Playback proxy address'), { target: { value: 'https://example.com/proxy' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save proxy' }));
  expect(theiaStore.getState().settings.proxyUrl).toBe('https://example.com/proxy');
});
