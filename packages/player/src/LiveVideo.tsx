import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';

export function LiveVideo({ sources, title }: { sources: string[]; title: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [index, setIndex] = useState(0);
  const url = sources[index];
  const youtube = url?.startsWith('https://www.youtube-nocookie.com/embed/');

  useEffect(() => {
    const video = ref.current;
    if (!video || !url || youtube) return;
    let active = true;
    const next = () => { if (active) setIndex(index + 1); };
    const timer = window.setTimeout(next, 20000);
    const ready = () => window.clearTimeout(timer);
    video.addEventListener('loadeddata', ready);
    video.addEventListener('error', next);
    let hls: Hls | undefined;
    if (Hls.isSupported() && !/\.mp4($|\?)/i.test(url)) {
      hls = new Hls();
      hls.on(Hls.Events.ERROR, (_, data) => { if (data.fatal) next(); });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else video.src = url;
    return () => {
      active = false;
      ready();
      video.removeEventListener('loadeddata', ready);
      video.removeEventListener('error', next);
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [url, index, youtube]);

  if (!url) return <div role="alert">This channel is unavailable. It may be restricted in your region.
    <button type="button" onClick={() => setIndex(0)}>Try again</button></div>;
  if (youtube) return <iframe title={title} src={url + '?autoplay=1'} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />;
  return <video ref={ref} aria-label={title} controls playsInline autoPlay />;
}
