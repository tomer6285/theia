/** A stall must persist for two seconds before it counts toward repeated failures. */
export class PlaybackWatchdog {
  private position = -1;
  private started = false;
  private since: number | undefined;
  private stalls: number[] = [];
  tick(now: number, position: number, expected: boolean, seeking = false): boolean {
    if (!expected || seeking) { this.since = undefined; this.position = position; return false; }
    if (position > this.position + 0.05 && this.position >= 0) {
      this.started = true;
      if (this.since !== undefined && now - this.since >= 2000) this.stalls.push(now);
      this.since = undefined;
    } else this.since ??= now;
    this.position = position;
    this.stalls = this.stalls.filter(time => now - time < 60000);
    return this.stalls.length >= 3 || (this.since !== undefined && now - this.since >= (this.started ? 15000 : 20000));
  }
}

export interface PlaybackChoices {
  audio?: { language: string; name?: string };
  /** Undefined uses viewer preferences; null keeps captions explicitly off. */
  subtitles?: { language: string; label: string; forced?: boolean } | null;
}
