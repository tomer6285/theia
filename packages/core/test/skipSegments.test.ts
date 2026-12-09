import { describe, expect, it } from 'vitest';
import { readSkipSegments, validSkipSegments } from '../src/skipSegments';
import { parseMiruroStreams } from '../src/metadata/miruro';

describe('skip markers', () => {
  it('reads explicit provider seconds, rejecting missing, malformed and empty ranges', () => {
    expect(readSkipSegments({ intro: { start: 5, end: 25 }, recap: { start: 0, end: 5 } }, 'provider'))
      .toHaveLength(2);
    for (const intro of [null, { start: '0', end: 20 }, { start: 0, end: 0 }, { start: -1, end: 10 }, { start: 0, end: Infinity }]) {
      expect(readSkipSegments({ intro }, 'provider')).toEqual([]);
    }
  });
  it('rejects markers outside the actual duration and conflicting ranges', () => {
    const markers = readSkipSegments({ intro: { start: 5, end: 25 }, recap: { start: 0, end: 10 } }, 'provider');
    expect(validSkipSegments(markers, 100)).toEqual([]);
    expect(validSkipSegments(markers.slice(0, 1), 20)).toEqual([]);
    expect(validSkipSegments(markers, NaN)).toEqual([]);
    expect(validSkipSegments(markers.slice(0, 1), 100)).toHaveLength(1);
  });
  it('keeps Miruro timestamps scoped to the server supplying them', () => {
    const streams = parseMiruroStreams(`const data={tracks:[{track:"sub",providers:[{provider:"A",servers:[
      {server:"A",intro:{start:10,end:30},recap:{start:0,end:10},streams:[{url:"https://cdn.example/a.m3u8",format:"hls"}]},
      {server:"B",streams:[{url:"https://cdn.example/b.m3u8",format:"hls"}]}
    ]}]}],config:{}}`);
    expect(streams).toHaveLength(2);
    expect(streams[0].skipSegments).toHaveLength(2);
    expect(streams[1].skipSegments).toEqual([]);
  });
});
