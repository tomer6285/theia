import React, { useRef, useState } from 'react';
import type { AnimeAudio, VideoPlayerProps } from './types';

type Props = VideoPlayerProps & { Player: React.ComponentType<VideoPlayerProps> };

export function AnimePlayback({ Player, ...props }: Props) {
  const [attempt, setAttempt] = useState({
    primary: props.stream, index: 0, generation: 0, time: props.initialTime, autoPlay: props.autoPlay,
  });
  const lastTime = useRef(props.initialTime);
  const activeGeneration = useRef(0);
  const initial = useRef(props.stream).current;
  const available = [initial, ...(props.availableStreams ?? []).filter(source =>
    source.id !== initial.id || source.audio !== initial.audio)];
  const sources = [attempt.primary, ...available.filter(source =>
    source.audio === attempt.primary.audio && source.id !== attempt.primary.id)];
  const options = (['sub', 'dub'] as const).filter(audio =>
    audio === attempt.primary.audio || available.some(source => source.audio === audio));

  const changeAudio = (audio: AnimeAudio, time: number | undefined, autoPlay: boolean) => {
    if (attempt.generation !== activeGeneration.current || audio === attempt.primary.audio) return;
    const primary = available.find(source => source.audio === audio);
    if (!primary) return;
    const generation = ++activeGeneration.current;
    lastTime.current = time;
    setAttempt({ primary, index: 0, generation, time, autoPlay });
    props.onSelectStream?.(primary);
  };

  return <Player {...props}
    key={attempt.generation}
    stream={sources[attempt.index]}
    availableStreams={[]}
    onSelectStream={undefined}
    animeAudio={options.length > 1 ? { options, onChange: changeAudio } : undefined}
    initialTime={attempt.time}
    autoPlay={attempt.autoPlay}
    onPlaybackFailure={time => {
      if (attempt.generation !== activeGeneration.current) return true;
      lastTime.current = time;
      if (attempt.index + 1 >= sources.length) return false;
      const generation = ++activeGeneration.current;
      setAttempt({ ...attempt, index: attempt.index + 1, generation, time });
      return true;
    }}
    onRetryPlayback={() => {
      const generation = ++activeGeneration.current;
      setAttempt({ ...attempt, index: 0, generation, time: lastTime.current });
    }}
  />;
}
