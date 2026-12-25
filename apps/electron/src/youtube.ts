// Local file pages have no HTTP referrer. YouTube requires the desktop
// app ID (electron-builder's appId) as an HTTPS origin for embedded players.
export function identifyYouTubeEmbed(url: URL, resourceType: string, headers: Record<string, string>) {
  if (resourceType !== 'subFrame' || url.origin !== 'https://www.youtube-nocookie.com'
      || !url.pathname.startsWith('/embed/')) return;
  const key = Object.keys(headers).find(name => name.toLowerCase() === 'referer') ?? 'Referer';
  if (!headers[key]) headers[key] = 'https://com.theia.app/';
}
