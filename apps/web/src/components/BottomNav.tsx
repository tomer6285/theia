import { House, Clapperboard, Tv, CirclePlay, Library, Settings } from 'lucide-react';
import React from 'react';
import './BottomNav.css';

export type TabType = 'home' | 'continue' | 'movies' | 'shows' | 'library' | 'settings';

interface BottomNavProps {
  activeTab: TabType;
  onChangeTab: (tab: TabType) => void;
}

const tabs = [
  { id: 'home', label: 'Home', icon: House },
  { id: 'movies', label: 'Movies', icon: Clapperboard },
  { id: 'shows', label: 'Shows', icon: Tv },
  { id: 'continue', label: 'Continue', icon: CirclePlay },
  { id: 'library', label: 'Library', icon: Library },
  { id: 'settings', label: 'Settings', icon: Settings },
] as const;

export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onChangeTab }) => (
  <div className="bottom-nav-container">
    <nav className="bottom-nav" aria-label="Main navigation">
      <div className="wordmark">
        <svg width="36" height="32" viewBox="0 0 36 32" aria-hidden="true">
          <path fill="currentColor" d="M1 16Q18 -10 35 16Q18 42 1 16Z"/>
          <path fill="var(--ink)" d="M15 9.5L25 16L15 22.5Z"/>
        </svg>Theia
      </div>
      {tabs.map((tab) => (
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
    </nav>
  </div>
);
