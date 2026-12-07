import { miruro } from '../metadata/miruro';
import type { IProvider, ProviderQuery } from '../types';

export class MiruroProvider implements IProvider {
  id = 'miruro';
  name = 'Miruro';
  priority = 55;

  resolveStreams(query: ProviderQuery) {
    const miruroId = query.anime?.miruroId;
    const episode = query.type === 'movie' ? 1 : query.episode;
    if (!miruroId || episode === undefined || !Number.isFinite(episode) || episode < 0) return Promise.resolve([]);
    return miruro.streams(miruroId, episode, query.signal);
  }
}
