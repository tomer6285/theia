import React from 'react';
import type { DownloadItem } from '@theia/core';
import styles from './Downloads.module.css';

export const downloadSize = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
export const downloadSpeed = (bytesPerSecond = 0) => {
  const rate = Number.isFinite(bytesPerSecond) ? Math.max(0, bytesPerSecond) : 0;
  return rate >= 1024 ** 2 ? `${(rate / 1024 ** 2).toFixed(1)} MB/s` : `${(rate / 1024).toFixed(0)} KB/s`;
};
export const statusLabels = { completed: 'Ready to watch', downloading: 'Downloading', queued: 'Queued', paused: 'Paused', failed: 'Download failed' } as const;

export const downloadStatus = (item: DownloadItem) => item.status !== 'downloading' ? statusLabels[item.status]
  : item.transferPhase === 'finalizing' ? 'Finishing video'
  : item.transferPhase === 'mixed' ? 'Downloading tracks'
  : item.transferPhase === 'audio' ? 'Downloading audio'
  : item.transferPhase === 'subtitles' ? 'Downloading subtitles'
  : item.transferPhase === 'artwork' ? 'Saving artwork'
  : item.transferPhase === 'video' ? 'Downloading video' : 'Downloading';

export function DownloadTransferProgress({ item }: { item: DownloadItem }) {
  const running = item.status === 'downloading';
  const showBar = item.status !== 'completed' && item.status !== 'queued';
  const total = item.totalBytes && Number.isFinite(item.totalBytes) ? item.totalBytes : undefined;
  const progress = item.progress === undefined ? undefined : Math.max(0, Math.min(.99, item.progress));
  const seconds = item.secondsRemaining;
  const remaining = seconds && Number.isFinite(seconds) && seconds > 0
    ? seconds < 60 ? 'About ' + Math.ceil(seconds) + ' sec left'
      : seconds < 3600 ? 'About ' + Math.ceil(seconds / 60) + ' min left'
      : 'About ' + Math.ceil(seconds / 3600) + ' hr left'
    : undefined;
  return <div className={styles.transferProgress}>
    {showBar && <progress className={styles.progressBar} max={1} value={progress}
      aria-label={`Download progress: ${item.media.title}`}
      aria-valuetext={progress === undefined ? 'Estimating progress' : `${item.totalBytesEstimated ? 'Approximately ' : ''}${Math.floor(progress * 100)} percent`} />}
    <div className={styles.transferMeta}>
      <span>{downloadSize(item.bytes)}{total && item.status !== 'completed' ? ` / ${item.totalBytesEstimated ? '~' : ''}${downloadSize(total)}` : ''}</span>
      {running && item.transferPhase !== 'finalizing' && <span>{downloadSpeed(item.bytesPerSecond)}</span>}
      {running && <span>{item.transferPhase === 'finalizing' ? 'Combining and checking files…' : remaining ?? 'Estimating time…'}</span>}
    </div>
    {showBar && total && item.totalBytesEstimated && <span className={styles.estimateNote}>Estimated total</span>}
  </div>;
}
