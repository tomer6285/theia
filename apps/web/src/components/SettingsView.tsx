import { DownloadSettings } from './Downloads';
import { TraktSettings } from './TraktSettings';
import { WatchBackupSettings } from './WatchBackupSettings';
import { DesktopUpdateSettings } from './DesktopUpdates';
import { HouseholdProfiles } from './HouseholdProfiles';
import { TouchSwitch, useWatchState } from '@theia/ui';
import React, { useState } from 'react';
import { theiaStore, getDefaultProxyUrl } from '@theia/core';
import { Play, Download, Users, Database, SlidersHorizontal } from 'lucide-react';
import styles from './SettingsView.module.css';

const sections = [
  { id: 'general', label: 'General', icon: Users, description: 'Manage profiles and keep Theia up to date.' },
  { id: 'playback', label: 'Playback', icon: Play, description: 'Choose what happens between episodes.' },
  { id: 'downloads', label: 'Downloads', icon: Download, description: 'Choose where to save and when to connect.' },
  { id: 'sync', label: 'Sync & backup', icon: Database, description: 'Sync with Trakt or import and export your watch data.' },
  { id: 'advanced', label: 'Advanced / Experimental', icon: SlidersHorizontal, description: 'Manage playback connections and experimental features.' },
] as const;
type Section = typeof sections[number]['id'];

export const SettingsView: React.FC = () => {
  const { settings } = useWatchState();
  const [section, setSection] = useState<Section>('general');
  const [proxyUrl, setProxyUrl] = useState(settings.proxyUrl || '');
  const [validationError, setValidationError] = useState('');
  const [proxySaved, setProxySaved] = useState(false);
  const availableSections = sections.filter(item => item.id !== 'downloads' || window.theiaElectron?.downloads);
  const selected = sections.find(item => item.id === section)!;

  const saveProxy = (event: React.FormEvent) => {
    event.preventDefault();
    const normalized = proxyUrl.trim();
    if (normalized) {
      try {
        const url = new URL(normalized, window.location.href);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
          || (window.location.protocol === 'file:' && !/^https?:\/\//.test(normalized))) throw new Error();
      } catch { setValidationError('Enter an HTTP(S) proxy address, or leave it blank.'); return; }
    }
    setValidationError('');
    theiaStore.getState().updateSettings({ proxyUrl: normalized });
    setProxyUrl(normalized);
    setProxySaved(true);
  };

  return <div className={`settings-view ${styles.page}`}>
    <header className={styles.pageHeader}><h1>Settings</h1></header>
    <div className={styles.layout}>
      <nav className={styles.navigation} aria-label="Settings sections">
        {availableSections.map(item => <button key={item.id} type="button" aria-current={section === item.id ? 'page' : undefined}
          aria-controls="settings-panel" onClick={() => setSection(item.id)}>
          <item.icon size={18} strokeWidth={1.7} aria-hidden="true" />{item.label}
        </button>)}
      </nav>
      <section className={styles.panel} id="settings-panel" aria-labelledby="settings-section-heading">
        <header className={styles.panelHeader}>
          <h2 id="settings-section-heading">{selected.label}</h2>
          <p>{selected.description}</p>
        </header>
        {section === 'playback' && <>
          <div className={styles.switchRows}>
            <TouchSwitch label="Autoplay next episode" description="Keep watching when an episode ends."
              checked={settings.autoPlayNext} onChange={autoPlayNext => theiaStore.getState().updateSettings({ autoPlayNext })} />
            <TouchSwitch label="Show intro and recap skip buttons" description="Show skip controls when timings are available."
              checked={settings.showSkipButtons} onChange={showSkipButtons => theiaStore.getState().updateSettings({ showSkipButtons })} />
            <TouchSwitch label="Automatically skip intros and recaps" description="Skip straight to the episode when timings are available."
              checked={settings.autoSkipIntroRecap} onChange={autoSkipIntroRecap => theiaStore.getState().updateSettings({ autoSkipIntroRecap })} />
          </div>
          <div className={styles.subsection}>
            <h3>Browsing</h3>
            <TouchSwitch label="Hide results without posters" description="Leave titles with missing or broken artwork out of search."
              checked={settings.hideResultsWithoutPosters} onChange={hideResultsWithoutPosters => theiaStore.getState().updateSettings({ hideResultsWithoutPosters })} />
          </div>
        </>}
        {section === 'downloads' && <DownloadSettings embedded />}
        {section === 'general' && <div className={styles.sections}><div className={styles.settingsSection}><HouseholdProfiles embedded /></div><div className={styles.settingsSection}><DesktopUpdateSettings /></div></div>}
        {section === 'sync' && <div className={styles.sections}><div className={styles.settingsSection}><TraktSettings embedded /></div><div className={styles.settingsSection}><WatchBackupSettings embedded /></div></div>}
        {section === 'advanced' && <>
          <div className={styles.switchRows}>
            <TouchSwitch label="Live TV tab"
              description="Browse live channels by country with Famelack."
              checked={settings.experimentalLiveTv}
              onChange={experimentalLiveTv => theiaStore.getState().updateSettings({ experimentalLiveTv })} />
            <TouchSwitch label="Sports Replays tab"
              description="Browse basketball, NFL, MLB and NHL replays. Replays stay out of history, Continue Watching and Trakt sync."
              checked={settings.experimentalSports}
              onChange={experimentalSports => theiaStore.getState().updateSettings({ experimentalSports })} />
          </div>
          <form className={styles.proxyForm} onSubmit={saveProxy}>
          <label htmlFor="playback-proxy">Playback proxy address</label>
          <p id="proxy-help">{getDefaultProxyUrl() ? 'Leave blank to use Theia’s built-in proxy.' : 'Some sources need a proxy. Leave blank for a direct connection.'}</p>
          <input id="playback-proxy" type="text" autoComplete="off" spellCheck={false} placeholder="https://your-proxy.example/api/proxy"
            aria-invalid={Boolean(validationError)} aria-describedby={validationError ? 'proxy-help proxy-error' : 'proxy-help'} value={proxyUrl}
            onChange={event => { setProxyUrl(event.target.value); setProxySaved(false); setValidationError(''); }} />
          {validationError && <p className={styles.error} role="alert" id="proxy-error">{validationError}</p>}
          <div className={styles.formActions}><button type="submit">Save proxy</button>{proxySaved && <span role="status">Proxy saved.</span>}</div>
        </form></>}
      </section>
    </div>
  </div>;
};
