import { TraktSettings } from './TraktSettings';
import { WatchBackupSettings } from './WatchBackupSettings';
import { DesktopUpdateSettings } from './DesktopUpdates';
import { HouseholdProfiles } from './HouseholdProfiles';
import { useWatchState } from '@theia/ui';
import React, { useState, useRef, useEffect } from 'react';
import { theiaStore, getDefaultProxyUrl } from '@theia/core';
import { colors, TouchPill, TouchSwitch } from '@theia/ui';

export const SettingsView: React.FC = () => {
  const { settings } = useWatchState();
  const [proxyUrl, setProxyUrl] = useState(settings.proxyUrl || '');
  const [autoPlayNext, setAutoPlayNext] = useState(settings.autoPlayNext);
  const [autoResume, setAutoResume] = useState(settings.autoResume);
  const [showSkipButtons, setShowSkipButtons] = useState(settings.showSkipButtons);
  const [autoSkipIntroRecap, setAutoSkipIntroRecap] = useState(settings.autoSkipIntroRecap);
  const [hideResultsWithoutPosters, setHideResultsWithoutPosters] = useState(settings.hideResultsWithoutPosters);
  const [experimentalSports, setExperimentalSports] = useState(settings.experimentalSports);
  const [validationError, setValidationError] = useState('');
  const savedTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(savedTimer.current), []);
  const [savedToast, setSavedToast] = useState(false);

  const handleSave = () => {
    const normalized = proxyUrl.trim();
    if (normalized) {
      try {
        const url = new URL(normalized, window.location.href);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
          || (window.location.protocol === 'file:' && !/^https?:\/\//.test(normalized))) throw new Error();
      } catch { setValidationError('Enter an HTTP(S) proxy address, or leave it blank.'); return; }
    }
    setValidationError('');
    theiaStore.getState().updateSettings({
      proxyUrl: normalized,
      autoPlayNext,
      autoResume,
      showSkipButtons,
      autoSkipIntroRecap,
      hideResultsWithoutPosters,
      experimentalSports,
    });
    setSavedToast(true);
    clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSavedToast(false), 2200);
  };

  return (
    <div className="settings-view">
      <div>
        <h1>Settings</h1>
        <p style={{ margin: 0, fontSize: '14px', color: colors.text.muted }}>
          Manage profiles, sync and playback preferences.
        </p>
      </div>

      <div className="settings-columns">
        <div className="settings-group">
          <HouseholdProfiles />
          <DesktopUpdateSettings />
          <WatchBackupSettings />
          <TraktSettings />

        </div>
        <div className="settings-group">
          <div
            style={{
              backgroundColor: colors.bg.surface,
              borderRadius: 12,
              padding: 22,
              border: `1.5px solid ${colors.border.subtle}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            <div>
              <h3 style={{ margin: '0 0 4px 0', fontSize: '17px', color: colors.text.primary, fontWeight: 800 }}>
                Playback proxy
              </h3>
              <p style={{ margin: 0, fontSize: '13px', color: colors.text.muted, lineHeight: '1.5' }}>
                Some servers need a playback proxy. {getDefaultProxyUrl() ? 'The local server routes these requests automatically. Leave blank to use it, or enter a custom endpoint.' : 'Enter your proxy address here, or leave it blank for a direct connection.'}
              </p>
            </div>

            <input
              type="text"
              aria-label="Playback proxy address"
              aria-invalid={Boolean(validationError)}
              aria-describedby={validationError ? 'proxy-error' : undefined}
              value={proxyUrl}
              onChange={(e) => setProxyUrl(e.target.value)}
              placeholder="https://theia-proxy.your-worker.workers.dev"
              style={{
                height: 48,
                borderRadius: 14,
                backgroundColor: colors.bg.elevated,
                border: `1.5px solid ${colors.border.subtle}`,
                padding: '0 16px',
                color: colors.text.primary,
                fontSize: '15px',
                outline: 'none',
              }}
            />
          </div>

          {validationError && <p role="alert" id="proxy-error" style={{ color: '#fca5a5' }}>{validationError}</p>}
          {/* Playback automation with TouchSwitch */}
          <div
            style={{
              backgroundColor: colors.bg.surface,
              borderRadius: 12,
              padding: 22,
              border: `1.5px solid ${colors.border.subtle}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <h3 style={{ margin: '0 0 4px 0', fontSize: '17px', color: colors.text.primary, fontWeight: 800 }}>
              Playback automation
            </h3>

            <TouchSwitch
              label="Autoplay next episode"
              description="Play the next episode when the current one ends. Available for direct video streams."
              checked={autoPlayNext}
              onChange={setAutoPlayNext}
            />
            <TouchSwitch label="Resume playback" description="Continue from your saved position when you return."
              checked={autoResume} onChange={setAutoResume} />
            <TouchSwitch label="Show intro and recap skip buttons"
              description="Show a skip button when reliable timestamps are available."
              checked={showSkipButtons} onChange={setShowSkipButtons} />
            <TouchSwitch label="Automatically skip intros and recaps"
              description="Skip without pressing a button when reliable timestamps are available."
              checked={autoSkipIntroRecap} onChange={setAutoSkipIntroRecap} />
          </div>

          <section style={{
            backgroundColor: colors.bg.surface,
            borderRadius: 12,
            padding: 22,
            border: `1.5px solid ${colors.border.subtle}`,
          }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 17, color: colors.text.primary }}>Search</h3>
            <TouchSwitch
              label="Hide results without posters"
              description="Hide search results when their artwork is missing or fails to load."
              checked={hideResultsWithoutPosters}
              onChange={setHideResultsWithoutPosters}
            />
          </section>

          <section style={{ backgroundColor: colors.bg.surface, borderRadius: 12, padding: 22,
            border: `1.5px solid ${colors.border.subtle}` }}>
            <h3 style={{ margin: '0 0 12px', fontSize: 17, color: colors.text.primary }}>Experimental features</h3>
            <TouchSwitch label="Sports Replays tab"
              description="Browse basketball, NFL, MLB and NHL replays. Sports replays won’t appear in history or Continue Watching, or sync with Trakt. Availability varies by source."
              checked={experimentalSports} onChange={setExperimentalSports} />
          </section>

          {/* Stream Provider Hierarchy */}
          <div
            style={{
              backgroundColor: colors.bg.surface,
              borderRadius: 12,
              padding: 22,
              border: `1.5px solid ${colors.border.subtle}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            <h3 style={{ margin: 0, fontSize: '17px', color: colors.text.primary, fontWeight: 800 }}>
              Playback providers
            </h3>
            <p style={{ margin: 0, fontSize: '13px', color: colors.text.muted, lineHeight: 1.4 }}>
              Theia checks these providers and switches automatically if one fails.
            </p>

            <p style={{ color: colors.text.secondary }}>VidLink, VixSrc and Vidora</p>
          </div>

          {/* Save Button */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <button
              type="button"
              onClick={handleSave}
              style={{
                height: 48,
                padding: '0 32px',
                borderRadius: 14,
                backgroundColor: colors.accent.primary,
                border: 'none',
                color: colors.text.inverse,
                fontWeight: 800,
                fontSize: '15px',
                cursor: 'pointer',
                touchAction: 'manipulation',
              }}
            >
              Save settings
            </button>
            {savedToast && (
              <span role="status" style={{ fontSize: '14px', color: colors.status.success, fontWeight: 700 }}>
                ✓ Preferences saved!
              </span>
            )}
          </div>

        </div>
      </div>
      {/* App Info */}
      <div style={{ marginTop: 16, borderTop: `1px solid ${colors.border.subtle}`, paddingTop: 18 }}>
        <div style={{ fontSize: '12px', color: colors.text.muted, lineHeight: '1.6' }}>
          <strong>Theia v0.1.2</strong><br />
          Your library and watch progress are saved on this device.
        </div>
      </div>
    </div>
  );
};
