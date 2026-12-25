import { expect, it } from 'vitest';
import { selectDownloadMaster } from '../src/download-hls';

const master = [
  '#EXTM3U',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="en",NAME="English",DEFAULT=YES,URI="en.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="es",NAME="Spanish",URI="es.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="unused",LANGUAGE="en",NAME="Unused",URI="unused.m3u8"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",LANGUAGE="en",NAME="English",URI="subs-en.m3u8"',
  '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",LANGUAGE="fr",NAME="French",URI="subs-fr.m3u8"',
  '#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=100,URI="iframes.m3u8"',
  ...[480, 720, 1080].flatMap(height => [
    `#EXT-X-STREAM-INF:BANDWIDTH=${height * 1000},RESOLUTION=1920x${height},AUDIO="audio",SUBTITLES="subs"`,
    height + '.m3u8',
  ]),
];
it('caps automatic downloads at 720p and selects the preferred audio and subtitles', () => {
  const selected = selectDownloadMaster(master, 'auto', { audioLanguages: ['es-MX'], subtitleLanguages: ['en'] });
  expect(selected.quality).toBe('720p');
  const text = selected.lines.join('\n');
  expect(text).toContain('720.m3u8');
  expect(text).toContain('URI="es.m3u8"');
  expect(text).toContain('URI="subs-en.m3u8"');
  for (const excluded of ['480.m3u8', '1080.m3u8', 'URI="en.m3u8"', 'unused.m3u8', 'subs-fr.m3u8', 'iframes.m3u8']) {
    expect(text).not.toContain(excluded);
  }
});
it('uses a lower available quality, or the lowest available when all exceed the cap', () => {
  const only480and1080 = master.filter(line => !line.includes('720'));
  expect(selectDownloadMaster(only480and1080, 'auto', { quality: '720p' }).quality).toBe('480p');
  expect(selectDownloadMaster(master, 'auto', { quality: '360p' }).quality).toBe('480p');
  expect(selectDownloadMaster(master, 'auto', { quality: 'best' }).quality).toBe('1080p');
  expect(selectDownloadMaster(master, '1080p').quality).toBe('1080p');
});
it('uses default audio if no language matches and removes disabled subtitles and their group reference', () => {
  const result = selectDownloadMaster(master, 'auto', { audioLanguages: ['ja'], subtitleLanguages: [] }).lines.join('\n');
  expect(result).toContain('URI="en.m3u8"');
  expect(result).not.toContain('TYPE=SUBTITLES');
  expect(result).not.toContain('SUBTITLES="subs"');
});

it('removes a disabled group reference even when it is the first variant attribute', () => {
  const result = selectDownloadMaster([
    '#EXTM3U',
    '#EXT-X-STREAM-INF:SUBTITLES="missing",BANDWIDTH=1000,RESOLUTION=1280x720',
    'video.m3u8',
  ], 'auto', { subtitleLanguages: [] });
  expect(result.lines[1]).toBe('#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=1280x720');
});
