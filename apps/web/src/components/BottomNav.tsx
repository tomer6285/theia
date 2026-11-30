import React from 'react';
import './BottomNav.css';

export type TabType = 'home' | 'continue' | 'movies' | 'shows' | 'library' | 'settings';

interface BottomNavProps {
  activeTab: TabType;
  onChangeTab: (tab: TabType) => void;
}

const tabs: Array<{ id: TabType; label: string; icon: React.ReactNode }> = [
  {
    id: 'home',
    label: 'Home',
    icon: (
      <>
        <path fill="#81a99c" d="M4 11 12 4l8 7v9H4z" />
        <path fill="#f0bc77" d="M9 20v-6h6v6" />
        <path stroke="#e8e6cc" d="m3 11 9-8 9 8" />
      </>
    ),
  },
  {
    id: 'continue',
    label: 'Continue',
    icon: (
      <>
        <path fill="#7cbbac" d="M6 3h12v18l-6-4-6 4z" />
        <path fill="#ffe2ad" d="m10 7 5 3-5 3z" />
      </>
    ),
  },
  {
    id: 'movies',
    label: 'Movies',
    icon: (
      <>
        <path fill="#6d648f" d="M4 10h16v10H4z" />
        <path fill="#e6b0a9" d="m3 7 16-4 1 4-16 4z" />
        <path stroke="#3e3b59" d="m7 6 2 3m4-5 2 3" />
        <path stroke="#ecd7ed" d="M8 15h8m-8 3h5" />
      </>
    ),
  },
  {
    id: 'shows',
    label: 'Shows',
    icon: (
      <>
        <path stroke="#eec179" d="m8 3 4 4 5-5" />
        <rect x="3" y="7" width="18" height="13" rx="3" fill="#739b92" />
        <rect x="5" y="9" width="11" height="9" rx="2" fill="#214b59" />
        <path stroke="#8de2dd" d="m7 14 3-2 3 2" />
        <circle cx="18.5" cy="12" r=".8" fill="#ffdfa4" />
        <path stroke="#c4ddc2" d="M18 16h1" />
      </>
    ),
  },
  {
    id: 'library',
    label: 'Library',
    icon: (
      <>
        <path fill="#77aeb6" d="m3 15 11-4 7 4v3l-11 4-7-4z" />
        <path fill="#c18bae" d="m3 11 11-4 7 4v3l-11 4-7-4z" />
        <path fill="#dbaf75" d="m3 7 11-4 7 4v3l-11 4-7-4z" />
        <path stroke="#ffedce" d="m5 8 5 3 8-3m-8 8 8-3m-8 7 8-3" />
      </>
    ),
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: (
      <>
        <path fill="#99acc9" d="m10 3 4 0 1 3 2 1 3-1 2 4-2 2v2l2 2-2 4-3-1-2 1-1 2h-4l-1-2-2-1-3 1-2-4 2-2v-2l-2-2 2-4 3 1 2-1z" />
        <circle cx="12" cy="12.5" r="4" fill="#29394f" />
        <path stroke="#f8cc89" d="M12 10.5v4m-2-2h4" />
      </>
    ),
  },
];

export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onChangeTab }) => (
  <div className="bottom-nav-container">
    <button className="nav-brand" onClick={() => onChangeTab('home')} type="button" aria-label="Theia home">
      <span aria-hidden="true">▶</span> Theia
    </button>
    <nav className="bottom-nav" aria-label="Main navigation">
      {tabs.map((tab) => (
        <button
          className="bottom-nav-tab"
          key={tab.id}
          type="button"
          onClick={() => onChangeTab(tab.id)}
          aria-current={activeTab === tab.id ? 'page' : undefined}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            {tab.icon}
          </svg>
          {tab.label}
        </button>
      ))}
    </nav>
  </div>
);
