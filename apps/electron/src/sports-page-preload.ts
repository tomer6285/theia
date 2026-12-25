import { ipcRenderer } from 'electron';

// This isolated, sandboxed preload exposes no API to the remote page. Reading
// at DOMContentLoaded avoids waiting for unrelated embeds, ads and media.
const mode = process.argv.find(arg => arg.startsWith('--theia-sports-kind='))?.split('=')[1] || 'auto';
let scheduled: ReturnType<typeof setTimeout> | undefined;
let completed = false;
let lastKind = '';
const started = Date.now();
function inspect() {
  if (completed) return;
  let snapshot: { kind: string; html?: string };
  const verification = /just a moment|attention required|verify (?:you are|you're) human|checking your browser/i.test(document.title)
    || !!document.querySelector('#challenge-form, #challenge-running, #cf-challenge-running');
  if (verification) snapshot = { kind: 'verification' };
  else if (document.readyState === 'loading') return;
  else {
    const catalog = !!document.querySelector('.short_item h3 a, .statvidp .eTitle a, .h_post_title a, .eBlock .eTitle a, .search-no-results');
    const source = [...document.querySelectorAll('.fullstory iframe[src], .fullstory a.su-button[href], .h_post_full .video-responsive iframe[src], .entry__article .yt-container iframe[src]')]
      .some(element => {
        try {
          const value = (element.getAttribute('src') || element.getAttribute('href') || '').trim();
          if (!value) return false;
          const url = new URL(value, location.href);
          return url.protocol === 'https:' && url.origin !== location.origin;
        }
        catch { return false; }
      });
    const emptyCatalog = !!document.querySelector('#allEntries, .search-results-empty') && Date.now() - started > 1000;
    const ready = mode === 'sources' ? source : mode === 'catalog' ? catalog || emptyCatalog : catalog || emptyCatalog || source;
    if (ready) {
      const html = document.documentElement.outerHTML;
      snapshot = html.length > 2000000 ? { kind: 'oversized' } : { kind: 'ready', html };
      completed = true;
    } else if (document.querySelector('.fullstory, .h_post_full, .entry__article, #allEntries') || Date.now() - started < 1000) {
      snapshot = { kind: 'pending' };
    } else snapshot = { kind: 'unknown' };
  }
  if (snapshot.kind === lastKind && !snapshot.html) return;
  lastKind = snapshot.kind;
  ipcRenderer.send('sports:page-snapshot', snapshot);
}
function schedule() {
  if (scheduled || completed) return;
  scheduled = setTimeout(() => { scheduled = undefined; inspect(); }, 30);
}
new MutationObserver(schedule).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
document.addEventListener('DOMContentLoaded', schedule);
setInterval(schedule, 500);
schedule();
