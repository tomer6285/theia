import React, { useState } from 'react';
import { theiaStore, type Episode, type StreamSource, type MediaItem } from '@theia/core';
import { MediaCard, useWatchState } from '@theia/ui';
import { groupHistory, HistoryCard } from './HistoryCard';
import { HistoryConfirmation } from './HistoryConfirmation';
import { HistoryOptions } from './HistoryOptions';
import { Watchlists } from './Watchlists';
import { DownloadsView } from './Downloads';
import styles from './HistoryCard.module.css';

export type LibrarySection = 'favorites' | 'history' | 'lists' | 'downloads';

interface LibraryViewProps {
  section?: LibrarySection;
  offlineOnly?: boolean;
  onSectionChange?: (section: LibrarySection) => void;
  onPlay?: (media: MediaItem, stream: StreamSource, episode?: Episode) => void;
  onSelectMedia: (media: MediaItem, episodeId?: string) => void;
  onDiscover?: () => void;
  onQuickPlay?: (media: MediaItem) => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({ onSelectMedia, onQuickPlay, onDiscover, section, onSectionChange, onPlay, offlineOnly = false }) => {
  useWatchState();
  const [localSection, setLocalSection] = useState<LibrarySection>('favorites');
  const activeTab = section ?? localSection;
  const setActiveTab = (next: LibrarySection) => { setLocalSection(next); onSectionChange?.(next); };
  const [confirmClear, setConfirmClear] = useState(false);
  const { favorites, history } = theiaStore.getState();
  const historyGroups = activeTab === 'history' ? groupHistory(history) : [];
  const count = historyGroups.length;

  return (
    <div className={styles.library}>
      <h1>Library</h1>
      <div className={styles.tabs} role="group" aria-label="Library sections">
        <button type="button" disabled={offlineOnly} title={offlineOnly ? 'Turn off offline mode to browse this section' : undefined} aria-pressed={activeTab === 'favorites'}
          onClick={() => setActiveTab('favorites')}>Favorites</button>
        <button type="button" disabled={offlineOnly} title={offlineOnly ? 'Turn off offline mode to browse this section' : undefined} aria-pressed={activeTab === 'history'}
          onClick={() => setActiveTab('history')}>History</button>
        <button type="button" disabled={offlineOnly} title={offlineOnly ? 'Turn off offline mode to browse this section' : undefined} aria-pressed={activeTab === 'lists'}
          onClick={() => setActiveTab('lists')}>Lists</button>
        {window.theiaElectron?.downloads && <button type="button" aria-pressed={activeTab === 'downloads'}
          onClick={() => setActiveTab('downloads')}>Downloads</button>}
      </div>
      {activeTab === 'downloads' ? <DownloadsView embedded onPlay={onPlay ?? (() => {})} /> : activeTab === 'lists' ? <Watchlists onSelectMedia={onSelectMedia} /> : activeTab === 'favorites' ? (
        favorites.length === 0 ? (
          <div className={styles.empty}>
            <h2>No favorites yet</h2>
            <p>Save a movie or show to find it here.</p>
            {onDiscover && <button className="discover-link" onClick={onDiscover}>Browse titles</button>}
          </div>
        ) : (
          <div className={styles.favorites}>
            {favorites.map(item => (
              <MediaCard key={item.id} media={item} width="100%"
                onPress={() => onSelectMedia(item)} onQuickPlay={onQuickPlay}
                progress={theiaStore.getState().getProgress(item.id)} isFavorite
                onToggleFavorite={() => theiaStore.getState().toggleFavorite(item)} />
            ))}
          </div>
        )
      ) : count === 0 ? (
        <div className={styles.empty}>
          <h2>No watch history yet</h2>
          <p>Movies and episodes you watch will appear here.</p>
            {onDiscover && <button className="discover-link" onClick={onDiscover}>Browse titles</button>}
        </div>
      ) : (
        <section className={styles.listing} aria-label="Recently watched">
          <header className={styles.toolbar}>
            <div><h2>Recently watched</h2><span>{count} {count === 1 ? 'title' : 'titles'}</span></div>
            <HistoryOptions label="History options">
              {close => (
                <button type="button" className={styles.danger} onClick={() => {
                  close();
                  setConfirmClear(true);
                }}>Clear history</button>
              )}
            </HistoryOptions>
          </header>
          {historyGroups.map(entries => (
            <HistoryCard key={`${entries[0].media.type}:${entries[0].media.id}`}
              entries={entries} onSelectMedia={onSelectMedia} />
          ))}
        </section>
      )}
      {confirmClear && (
        <HistoryConfirmation title="Clear history?" action="Clear history" onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            setConfirmClear(false);
            theiaStore.getState().clearHistory();
          }}>
          This will remove all titles and their saved watch progress from your history.
        </HistoryConfirmation>
      )}
    </div>
  );
};
