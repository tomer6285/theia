import { ChoiceMenu } from './ChoiceMenu';
import { House, Clapperboard, Tv, Palette, Library, Settings, Trophy, RadioTower, Download } from 'lucide-react';
import React from 'react';
import { themes, applyTheme } from '../theme';
import './BottomNav.css';

export type TabType = 'home' | 'movies' | 'shows' | 'live-tv' | 'sports' | 'library' | 'settings' | 'downloads';

interface BottomNavProps {
  liveTvEnabled?: boolean;
  sportsEnabled?: boolean;
  activeTab: TabType;
  onChangeTab: (tab: TabType) => void;
}

const tabs = [
  { id: 'home', label: 'Home', icon: House },
  { id: 'movies', label: 'Movies', icon: Clapperboard },
  { id: 'shows', label: 'Shows', icon: Tv },
  { id: 'live-tv', label: 'Live TV', icon: RadioTower },
  { id: 'sports', label: 'Sports Replays', icon: Trophy },
  { id: 'library', label: 'Library', icon: Library },
] as const;

export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onChangeTab, liveTvEnabled = false, sportsEnabled = false }) => {
  const [theme, setTheme] = React.useState(document.documentElement.dataset.theme ?? themes[0]);
  return (
  <div className="bottom-nav-container">
    <nav className={`bottom-nav${liveTvEnabled ? ' has-live-tv' : ''}${sportsEnabled ? ' has-sports' : ''}`} aria-label="Main navigation">
      <div className="wordmark">
        <svg width="36" height="32" viewBox="0 0 36 32" aria-hidden="true">
          <path fill="currentColor" d="M1 16Q18 -10 35 16Q18 42 1 16Z"/>
          <path fill="var(--ink)" d="M15 9.5L25 16L15 22.5Z"/>
        </svg>Theia
      </div>
      {tabs.filter(tab => (tab.id !== 'live-tv' || liveTvEnabled) && (tab.id !== 'sports' || sportsEnabled)).map((tab) => (
        <button
          className="bottom-nav-tab"
          key={tab.id}
          type="button"
          onClick={() => onChangeTab(tab.id)}
          aria-current={activeTab === tab.id ? 'page' : undefined}
        >
          <tab.icon size={19} strokeWidth={1.8} aria-hidden="true" />
          {tab.label}
        </button>
      ))}
      {window.theiaElectron?.downloads && <button className="bottom-nav-tab" type="button" onClick={() => onChangeTab('downloads')}
        aria-current={activeTab === 'downloads' ? 'page' : undefined}><Download size={19} strokeWidth={1.8} aria-hidden="true" />Downloads</button>}
      <ChoiceMenu className="theme-picker" label="Theme" options={themes} value={theme} swatches
        onChoose={name => { applyTheme(name); setTheme(name); }}>
        <Palette size={19} aria-hidden="true" />Theme
      </ChoiceMenu>
      <button className="bottom-nav-tab" type="button" onClick={() => onChangeTab('settings')}
        aria-current={activeTab === 'settings' ? 'page' : undefined}>
        <Settings size={19} strokeWidth={1.8} aria-hidden="true" />
        Settings
      </button>
    </nav>
  </div>
);
};
