import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EmbedPlayerHeader, PlayerIcon, playerStyles } from '@theia/player';
import { useModal } from '@theia/ui';
import { loadReplaySources, type SportsReplay } from '../sports/replays';
import { autoplayReplayUrl, initialReplaySource, nextReplaySource, replayChoices, replayTitle, type ReplayChoice } from '../sports/playback';
import './SportsPlayer.css';

function ReplayFrame({ source, generation, onReady, onFailure }: {
  source: ReplayChoice; generation: number; onReady: () => void; onFailure: () => void;
}) {
  const loaded = useRef(false);
  const [id] = useState(() => crypto.randomUUID());
  const [mounted, setMounted] = useState(!window.theiaElectron?.sports?.watchPlayer);
  const url = autoplayReplayUrl(source);
  const callbacks = useRef({ onReady, onFailure });
  callbacks.current = { onReady, onFailure };
  useEffect(() => {
    let alive = true;
    loaded.current = false;
    const timeout = setTimeout(() => { if (alive && !loaded.current) callbacks.current.onFailure(); }, 20000);
    const stop = window.theiaElectron?.sports?.watchPlayer?.(id, url, report => {
      if (!alive) return;
      if (report.type === 'watching') setMounted(true);
      else if (report.type === 'failed') callbacks.current.onFailure();
      else if (report.type === 'loaded') { loaded.current = true; clearTimeout(timeout); callbacks.current.onReady(); }
    });
    return () => { alive = false; clearTimeout(timeout); stop?.(); };
  }, [id, url, generation]);
  return mounted ? <iframe name={`sports-player-${id}`} src={url} title={`${source.label} replay player`}
    sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
    allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowFullScreen referrerPolicy="origin"
    onLoad={() => { loaded.current = true; callbacks.current.onReady(); }} onError={() => callbacks.current.onFailure()} /> : null;
}

export function SportsPlayer({ replay, onBack }: { replay: SportsReplay; onBack: () => void }) {
  const [sources, setSources] = useState<ReplayChoice[]>([]);
  const [session, setSession] = useState<{ source: ReplayChoice; generation: number }>();
  const current = useRef(session);
  const generation = useRef(0);
  const failed = useRef(new Set<string>());
  const [resolving, setResolving] = useState(true);
  const [connecting, setConnecting] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [picker, setPicker] = useState(false);
  const [fullscreenError, setFullscreenError] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);
  const sourceButton = useRef<HTMLButtonElement>(null);
  const exitFullscreen = () => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); };
  const back = () => { exitFullscreen(); onBack(); };
  const ref = useModal(true, () => {
    if (picker) setPicker(false);
    else if (document.fullscreenElement) exitFullscreen();
    else onBack();
  });
  const choose = (source: ReplayChoice, manual = false) => {
    if (manual) failed.current.clear();
    const next = { source, generation: ++generation.current };
    current.current = next;
    setSession(next); setConnecting(true); setError(''); setPicker(false);
  };
  useEffect(() => {
    const controller = new AbortController();
    setResolving(true); setError(''); setNotice(''); setSession(undefined); current.current = undefined;
    failed.current.clear();
    loadReplaySources(replay, controller.signal).then(items => {
      if (controller.signal.aborted) return;
      const choices = replayChoices(items);
      setSources(choices);
      const first = initialReplaySource(choices);
      if (first) choose(first);
      else setError('No replay source is available for the start of this game. Try again later.');
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Couldn’t load this replay. Try again.');
    }).finally(() => { if (!controller.signal.aborted) setResolving(false); });
    return () => { controller.abort(); current.current = undefined; };
  }, [replay, attempt]);
  useEffect(() => {
    if (!picker) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    return () => { sourceButton.current?.focus(); };
  }, [picker]);
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(''), 4500);
    return () => clearTimeout(timeout);
  }, [notice]);
  const fail = (token: number) => {
    const active = current.current;
    if (!active || active.generation !== token || failed.current.has(active.source.url)) return;
    failed.current.add(active.source.url);
    const next = nextReplaySource(sources, active.source, failed.current);
    if (next) { setNotice(`Trying ${next.label}…`); choose(next); }
    else { setConnecting(false); setError('No other sources are available for this replay. Retry, or choose a source.'); }
  };
  const tryAnother = () => {
    if (session) fail(session.generation);
  };
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (ref.current?.requestFullscreen) await ref.current.requestFullscreen();
      else throw new Error();
      setFullscreenError('');
    } catch { setFullscreenError('Fullscreen couldn’t start. Try again, or use the player’s fullscreen control.'); }
  };
  const retry = () => {
    if (!session) { setAttempt(value => value + 1); return; }
    failed.current.clear(); choose(session.source);
  };
  return createPortal(<div ref={ref} className="video-player sports-cinema" role="dialog" aria-modal="true" aria-label={`${replay.title} replay`} tabIndex={-1}>
    <style>{playerStyles}</style>
    {session && !error && <ReplayFrame key={session.generation} source={session.source} generation={session.generation}
      onReady={() => { if (current.current?.generation === session.generation) setConnecting(false); }} onFailure={() => fail(session.generation)} />}
    <EmbedPlayerHeader title={replayTitle(replay.title)} subtitle={`${replay.league} replay`} onBack={back}>
      <div className="sports-cinema-tools">
        {session && !error && <button type="button" className="player-text-button sports-another" onClick={tryAnother}>Try another source</button>}
        {sources.length > 0 && <button ref={sourceButton} type="button" className="player-secondary" aria-label="Choose source" aria-expanded={picker}
          aria-controls="sports-player-sources" onClick={() => setPicker(value => !value)}><PlayerIcon name="server" /><span>Sources</span></button>}
        <button type="button" className="player-icon" aria-label="Toggle fullscreen" onClick={() => void toggleFullscreen()}><PlayerIcon name="fullscreen" /></button>
      </div>
    </EmbedPlayerHeader>
    {(resolving || (connecting && !error)) && <div className="sports-cinema-status" role="status"><span className="player-spinner" />
      <h3>{resolving ? 'Finding a replay…' : 'Opening your replay…'}</h3><p>{resolving ? 'Checking available sources for this game.' : session?.source.label}</p></div>}
    {notice && !error && <p className="sports-cinema-notice" role="status">{notice}</p>}
    {fullscreenError && <p className="sports-cinema-notice" role="alert">{fullscreenError}</p>}
    {error && <div className="player-recovery" role="alert"><div className="player-state-icon"><PlayerIcon name="server" /></div>
      <h3>Replay couldn’t start</h3><p>{error}</p><div className="player-recovery-actions">
        <button type="button" className="player-primary" onClick={retry}>Try again</button>
        {sources.length > 1 && <button type="button" className="player-secondary" onClick={() => setPicker(true)}>Choose source</button>}
        <button type="button" className="player-secondary" onClick={back}>Back to sports</button></div></div>}
    {picker && <div ref={menuRef} id="sports-player-sources" className="player-servers is-embed sports-cinema-sources" role="dialog" aria-label="Replay sources">
      <div className="player-servers-heading"><div><h3>Replay sources</h3><p>Full replays start automatically.</p></div>
        <button type="button" className="player-icon" aria-label="Close source selector" onClick={() => setPicker(false)}><PlayerIcon name="close" /></button></div>
      {sources.map(source => <button type="button" key={source.url} className="player-server-option" aria-pressed={source.url === session?.source.url}
        onClick={() => { setNotice(''); choose(source, true); }}><span className="player-server-label">{source.label}<small>{failed.current.has(source.url) ? 'Couldn’t load. Select to retry.' : source.condensed ? 'Condensed replay' : source.part ? `Full replay, part ${source.part}` : 'Full replay'}</small></span>
        {source.url === session?.source.url && <PlayerIcon name="check" />}</button>)}
    </div>}
  </div>, document.body);
}
