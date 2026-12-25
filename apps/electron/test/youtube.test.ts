import { expect, it } from 'vitest';
import { identifyYouTubeEmbed } from '../src/youtube';
import manifest from '../package.json';

const embed = new URL('https://www.youtube-nocookie.com/embed/Jak7ea2IRfo?autoplay=1');

it('identifies local desktop embeds with the installed application ID', () => {
  const headers = {};
  identifyYouTubeEmbed(embed, 'subFrame', headers);
  expect(headers).toEqual({ Referer: `https://${manifest.build.appId}/` });
});

it('preserves existing referrers and ignores unrelated requests', () => {
  const headers = { referer: 'https://example.org/' };
  identifyYouTubeEmbed(embed, 'subFrame', headers);
  expect(headers).toEqual({ referer: 'https://example.org/' });
  const other = {};
  identifyYouTubeEmbed(embed, 'xhr', other);
  identifyYouTubeEmbed(new URL('/other', embed), 'subFrame', other);
  identifyYouTubeEmbed(new URL('https://example.org/embed/video'), 'subFrame', other);
  expect(other).toEqual({});
});
