import React from 'react';
import { PlayerIcon } from './playerChrome';

/** Shared heading for embedded movie, show and sports players. */
export function EmbedPlayerHeader({ title, subtitle, onBack, children }: {
  title: string; subtitle: string; onBack?: () => void; children?: React.ReactNode;
}) {
  return <div className="player-embed-header">
    <div className="player-heading">
      {onBack && <button type="button" className="player-icon" aria-label="Back" onClick={onBack}><PlayerIcon name="back" /></button>}
      <div className="player-title-block"><span className="player-eyebrow">{subtitle}</span><h2 title={title}>{title}</h2></div>
    </div>
    {children}
  </div>;
}
