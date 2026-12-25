export interface DownloadResource {
  kind: string;
  weight: number;
  bytes?: number;
  hint?: number;
  received: number;
  done: boolean;
}

/** Forecast unknown resources from completed resources, preferring the same track. */
export class DownloadProgress {
  readonly resources: DownloadResource[] = [];
  ready = false;
  overheadBytes = 0;

  add(kind: string, weight = 1, hint?: number): DownloadResource {
    const resource: DownloadResource = { kind, weight: Number.isFinite(weight) && weight > 0 ? weight : 1, hint: hint && Number.isFinite(hint) && hint > 0 ? hint : undefined, received: 0, done: false };
    this.resources.push(resource);
    return resource;
  }

  snapshot(downloaded: number, speed: number) {
    if (!this.ready || !this.resources.length) return {};
    const samples = new Map<string, { bytes: number; weight: number }>();
    let sampleBytes = 0, sampleWeight = 0;
    for (const resource of this.resources) {
      if (!resource.done || resource.bytes === undefined) continue;
      const sample = samples.get(resource.kind) ?? { bytes: 0, weight: 0 };
      sample.bytes += resource.bytes; sample.weight += resource.weight;
      samples.set(resource.kind, sample);
      sampleBytes += resource.bytes; sampleWeight += resource.weight;
    }
    const hinted = this.resources.filter(resource => resource.hint !== undefined);
    const average = sampleWeight > 0 ? sampleBytes / sampleWeight : hinted.length
      ? hinted.reduce((sum, resource) => sum + resource.hint!, 0) / hinted.reduce((sum, resource) => sum + resource.weight, 0)
      : undefined;
    let total = this.overheadBytes;
    let estimated = false;
    for (const resource of this.resources) {
      if (resource.bytes !== undefined) { total += Math.max(resource.bytes, resource.received); continue; }
      estimated = true;
      const sameTrack = samples.get(resource.kind);
      const prediction = sameTrack ? sameTrack.bytes / sameTrack.weight
        : resource.hint !== undefined ? resource.hint / resource.weight
        : resource.kind === 'artwork' || resource.kind === 'subtitles' ? 0 : average;
      if (prediction === undefined) return {};
      total += Math.max(resource.received, prediction * resource.weight);
    }
    total = Math.max(downloaded, Math.round(total));
    const finished = this.resources.every(resource => resource.done);
    const remaining = Math.max(0, total - downloaded);
    return {
      totalBytes: total,
      totalBytesEstimated: estimated,
      // Completion is a queue state, never a prediction.
      progress: total > 0 ? Math.min(.99, downloaded / total) : 0,
      secondsRemaining: speed > 0 && remaining > 0 && !finished ? remaining / speed : undefined,
    };
  }
}
