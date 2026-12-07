import React, { useRef, useState } from 'react';
import type { VideoPlayerProps } from './types';

type Props = VideoPlayerProps & { Player: React.ComponentType<VideoPlayerProps> };

export function AnimePlayback({ Player, ...props }: Props) {
  const [attempt, setAttempt] = useState({ index: 0, generation: 0, time: props.initialTime });
  const lastTime = useRef(props.initialTime);
  const activeGeneration = useRef(0);
  const sources = [props.stream, ...(props.availableStreams ?? []).filter(source =>
    source.audio === props.stream.audio && source.id !== props.stream.id)];

  return <Player {...props}
    key={attempt.generation}
    stream={sources[attempt.index]}
    availableStreams={[]}
    onSelectStream={undefined}
    initialTime={attempt.time}
    onPlaybackFailure={time => {
      if (attempt.generation !== activeGeneration.current) return true;
      lastTime.current = time;
      if (attempt.index + 1 >= sources.length) return false;
      const generation = ++activeGeneration.current;
      setAttempt({ index: attempt.index + 1, generation, time });
      return true;
    }}
    onRetryPlayback={() => {
      const generation = ++activeGeneration.current;
      setAttempt({ index: 0, generation, time: lastTime.current });
    }}
  />;
}
