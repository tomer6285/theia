import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderManager } from '../src/providers/manager';
import { parseMiruroEpisodes, parseMiruroSearch, parseMiruroStreams } from '../src/metadata/miruro';
import { animeFromTrakt, animeTraktMatch, isConfirmedAnime } from '../src/metadata/animeMappings';
import { searchCatalog } from '../src/metadata/catalog';
import { groupAnimeSearchResults } from '../src/metadata/animeCollections';

const searchPage = `<script>data={items:[
{id:"one-piece",external_ids:{anilist:["21"],mal:["21"]},title:{english:"One Piece"},format:"TV"},
{id:"red",external_ids:{anilist:["141902"]},title:{romaji:"One Piece Film: Red"},format:"MOVIE"}
],entityItems:[]}</script>`;

const episodePage = `<script>const list=[{number:2},{number:1},{number:1.5},{number:1}];
const data={tracks:[
{track:"ssub",providers:[{provider:"A",subtitles:[{language:"en",file:"https://cdn.example/en.vtt"}],servers:[{server:"Server A",Referer:"https://cdn.example/",streams:[{url:"https://cdn.example/master.m3u8",format:"hls"}]}]}]},
{track:"dub",providers:[{provider:"B",servers:[{server:"Server B",streams:[{url:"https://cdn.example/master.m3u8",format:"hls"}]}]}]}
],config:{}};</script>`;

afterEach(() => vi.unstubAllGlobals());

describe('Miruro catalog', () => {
  it('keeps catalog identity and fractional episode numbering', () => {
    expect(parseMiruroSearch(searchPage)).toMatchObject([
      { id: 'anilist:21', type: 'series', anime: { miruroId: 'one-piece' } },
      { id: 'anilist:141902', type: 'movie', title: 'One Piece Film: Red' },
    ]);
    expect(parseMiruroEpisodes(episodePage, 'anilist:21').map(e => e.id))
      .toEqual(['anilist:21:1:1', 'anilist:21:1:1.5', 'anilist:21:1:2']);
  });

  it('uses the cover URL returned by Miruro search', () => {
    const poster = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx14719-VT5dRzTBSZ0w.jpg';
    const html = `items:[{id:"jojo",external_ids:{anilist:["14719"]},title:{english:"JoJo's Bizarre Adventure"},format:"TV",cover_url:"${poster}"}],entityItems:[]`;
    expect(parseMiruroSearch(html)).toMatchObject([{ id: 'anilist:14719', poster }]);
  });

  it('keeps both audio choices when the URL is shared and routes anime only to Miruro', async () => {
    const streams = parseMiruroStreams(episodePage);
    expect(streams).toMatchObject([
      { audio: 'sub', format: 'hls', subtitles: [{ language: 'en' }] },
      { audio: 'dub', format: 'hls' },
    ]);
    const anime = vi.fn().mockResolvedValue(streams);
    const screen = vi.fn().mockResolvedValue([]);
    const manager = new ProviderManager({ providers: [
      { id: 'miruro', name: 'Miruro', priority: 1, resolveStreams: anime },
      { id: 'screen', name: 'Screen', priority: 1, resolveStreams: screen },
    ] });
    expect(await manager.resolveStreams({ imdbId: 'anilist:21', type: 'series', anime: { miruroId: 'one-piece' } }))
      .toHaveLength(2);
    expect(screen).not.toHaveBeenCalled();
    await manager.resolveStreams({ imdbId: 'tt11737520', type: 'series' });
    expect(anime).toHaveBeenCalledTimes(1);
    expect(screen).toHaveBeenCalledTimes(1);
  });

  it('filters by verified ID and keeps the live-action title of the same name', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('anime-list-mini')) return Response.json([{ type: 'TV', imdb_id: ['tt0388629'] }]);
      if (url.includes('/catalog/movie/')) return Response.json({ metas: [] });
      return Response.json({ metas: [
        { id: 'tt0388629', name: 'One Piece' }, { id: 'tt11737520', name: 'One Piece' },
      ] });
    }));
    const found = await searchCatalog('One Piece', 'screen');
    expect(found.animeMatch).toBe(true);
    expect(found.items.map(item => item.id)).toEqual(['tt11737520']);
    expect(isConfirmedAnime(found.items[0])).toBe(false);
  });

  it('keeps anime search isolated and surfaces an upstream block', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(searchPage))
      .mockResolvedValueOnce(new Response('<title>Attention Required! | Cloudflare</title>'));
    vi.stubGlobal('fetch', fetch);
    expect((await searchCatalog('One Piece', 'anime')).items).toHaveLength(2);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('https://miruro.cx/search?q=One+Piece');
    await expect(searchCatalog('One Piece', 'anime')).rejects.toThrow('Miruro is unavailable');
  });

  it('only opts verified anime entries into Trakt matching', () => {
    expect(animeTraktMatch('1', 'series')).toMatchObject({ imdbId: 'tt0213338', episodes: 26 });
    expect(animeFromTrakt('tt16183464', 'movie')).toMatchObject({ aniListId: '141902' });
    expect(animeTraktMatch('21', 'series')).toBeUndefined();
    expect(animeFromTrakt('tt11737520', 'series')).toBeUndefined();
  });
});

it('groups the modern JoJo releases in order and leaves the spin-off separate', () => {
  const make = (id: string, title: string, poster?: string) => ({
    id: `anilist:${id}`, title, poster, type: 'series' as const, anime: { aniListId: id, miruroId: `miruro-${id}` },
  });
  const egypt = make('20799', 'Battle in Egypt');
  const rohan = make('21776', 'Thus Spoke Rohan Kishibe');
  const first = make('14719', "JoJo's Bizarre Adventure (TV)", 'https://cdn.example/jojo.jpg');
  const ova = make('666', "JoJo's Bizarre Adventure");
  const stardust = make('20474', 'Stardust Crusaders');

  const [collection, ...others] = groupAnimeSearchResults([egypt, rohan, first, ova, stardust]);
  expect(others).toEqual([rohan, ova]);
  expect(collection).toMatchObject({
    id: 'anime-collection:jojo', title: "JoJo's Bizarre Adventure", poster: 'https://images.metahub.space/poster/medium/tt2359704/img',
    animeParts: [{ media: first }, { media: stardust }, { media: egypt }],
  });
  expect(groupAnimeSearchResults([stardust, rohan])).toEqual([stardust, rohan]);
});
