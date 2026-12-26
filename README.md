# Theia

Theia is a touch-friendly app for browsing and watching movies and shows on the web, desktop, and Android—complete with watch-progress tracking, custom lists, and Trakt sync.

## Download

Grab ready-to-run desktop installers and Android APKs from the [Releases page](https://github.com/tomer6285/theia/releases).

If you’d rather run the web app on your own hardware, you can self-host it in a couple of minutes with Docker Compose.

## Self-host with Docker Compose

Clone the repo and start Theia using the included [Docker Compose file](docker-compose.yml):

```bash
git clone https://github.com/tomer6285/theia.git
cd theia
docker compose up -d --build
```

Then open **http://localhost:3000** on the host machine. The built-in playback proxy works automatically as long as **Settings → Advanced / Experimental → Playback proxy address** is left blank.

### Access from other devices on your network

By default, Theia binds only to `127.0.0.1`. To watch from phones, tablets, or TVs on your home network, create a `.env` file next to `docker-compose.yml` with your host machine’s LAN IP:

```dotenv
THEIA_BIND_IP=192.168.1.50
```

Restart the container and open `http://<host-lan-ip>:3000` from any device on your network:

```bash
docker compose up -d
```

### Exposing Theia to the internet

If you make your instance reachable outside your home network:

- Put it behind an **HTTPS reverse proxy** with authentication and rate limiting.
- Set `ALLOWED_HOSTS` in `.env` to a comma-separated list of trusted streaming provider and CDN hostnames (including any CDN domains your streams redirect to) so the built-in proxy only fetches from hosts you allow.

### Using Trakt on a self-hosted instance

Playback works fine over plain HTTP on your LAN, but Trakt sign-in from other devices requires **HTTPS**. (Opening the app directly at `http://localhost:3000` can also use the default local Trakt development setup.)

To enable Trakt on your domain (for example, `https://theia.example.com`):

1. Register that origin and callback URL in your Trakt API app.
2. Add your Trakt client ID and callback URL to `.env`:

   ```dotenv
   VITE_TRAKT_CLIENT_ID=your-trakt-client-id
   VITE_TRAKT_WEB_REDIRECT_URI=https://theia.example.com/
   ```

3. Rebuild and restart the container, then connect your account in **Settings**:

   ```bash
   docker compose up -d --build
   ```

## Experimental Live TV tab

Enable **Settings → Advanced / Experimental → Live TV tab**. Live TV opens with the [United States](https://famelack.com/tv/us). Select the country name to search the directory, with the United States listed first. Choose a channel to start playback. Listings come from Famelack and availability varies by region. Live TV is hidden in offline mode.

## Experimental Sports Replays tab

Enable **Settings → Advanced / Experimental → Sports Replays tab** to show Sports Replays beside Shows. Browse NHL listings from HockeyReplays, MLB listings from MLB Live, NFL listings from NFL Video, NBA listings from BasketballReplays and WNBA, college basketball and Euroleague listings from Basketball Video, and search for teams or games. Selecting a game opens the fullscreen player and automatically selects a full replay source. Source links are read as soon as the page is ready; embedded players and alternate servers do not delay discovery. Alternatives are checked only when needed, and transient discovery failures get one automatic retry. Use Sources to pick another server, a condensed replay, or a numbered part. Sports playback does not save watch history or resume positions, appear in Continue Watching, or sync with Trakt.

Replay availability depends on these providers and their external video hosts. The desktop player automatically tries another compatible source on HTTP/network failures or initial load timeouts. It never skips ahead to a later game part. Errors displayed inside a third-party player may not be detectable; use Try another source when needed. Browser autoplay restrictions may still require pressing Play inside the video. On desktop, listings load in a separate browser session. If a source requires verification, Theia opens a small window to complete it and retains that site’s session for future requests. Closing that window cancels the request. Other platforms use the configured playback proxy; if your proxy restricts hostnames, allow `hockeyreplays.com`, `mlblive.net`, `nfl-video.com`, `basketballreplays.net`, `basketball-video.com`, `nhlgamestoday.com` and `nbaontv.com`. Embedded players connect directly to their video hosts.

## Tips for watching & syncing

- Choose **Anime** in the dropdown beside the search field’s clear button to search Miruro. **Movies & TV** uses Cinemeta and filters titles with known anime IDs. Theia offers **Try Anime** when a Movies & TV result has no streams.
- Theia keeps anime watch progress locally and syncs it with Trakt where it has a verified movie or episode match. If you restrict the playback proxy by hostname, include `miruro.cx` and the trusted CDN hosts used for the streams and subtitles you play.
- Anime watch sync uses a bundled snapshot of [AniBridge mappings](https://github.com/anibridge/anibridge-mappings). It resolves movie and episode matches through Trakt and leaves ambiguous entries in local history. You can link a movie or individual episode from Trakt settings. To refresh the bundled mappings, run `node scripts/update-anime-trakt-mappings.cjs`.

- **Switch servers anytime:** If a stream fails or buffers, pick another server from the player.
- **Subtitles & audio:** Use the built-in player controls to switch audio tracks or adjust subtitles. External embedded players manage their own controls and won’t update your watch progress in Theia.
- **Back up your library:** Go to **Settings → Sync & backup → Watch backup** to export or import your watch history, resume positions, favorites, and custom lists as JSON (credentials and proxy settings are never included).
- **Sync across devices:** Sign in to **Trakt** in **Settings → Sync & backup** to keep your watch history, progress, and favorites in sync everywhere.

## Build installers & APKs with `release.sh`

You can package desktop installers or an Android APK yourself using [`release.sh`](release.sh). Make sure you have **Node.js 22**, the **pnpm** version specified in [`package.json`](package.json), and dependencies installed first:

```bash
pnpm install --frozen-lockfile
```

Run `./release.sh` with no flags to run the core unit tests and build desktop packages for your current OS and CPU architecture:

```bash
./release.sh
```

Desktop artifacts (Linux AppImage / `.deb` / `.rpm`, Windows installer, or macOS `.dmg`) are written to `apps/electron/release/`.

### Common options

| Flag | What it builds / does |
| --- | --- |
| `--linux-only` | Build Linux AppImage, `.deb`, and `.rpm` (if `rpmbuild` is installed) |
| `--win-only` | Build Windows installers |
| `--mac-only` | Build macOS `.dmg` (must be run on macOS) |
| `--android-only` | Build a signed Android APK via Expo EAS |
| `--x64` / `--arm64` / `--all-arch` | Target `x64`, `arm64`, or both architectures for desktop builds |
| `--skip-rpm` / `--rpm-only` | Skip RPM packaging, or build only `.rpm` packages |
| `--dir` | Output unpacked desktop app folders instead of installers |
| `--skip-tests` | Skip the core unit tests before packaging |
| `-h`, `--help` | Show all supported options |

**Examples:**

```bash
# Build Linux packages for both x64 and ARM64
./release.sh --linux-only --all-arch

# Build a signed Android APK with Expo EAS (sign in first with: npx eas-cli@latest login)
./release.sh --android-only
```

### Publish desktop updates

Set the GitHub Actions repository variable `THEIA_UPDATE_PUBLIC_KEY` to an Ed25519 public key in PEM format and the Actions secret `THEIA_UPDATE_SIGNING_KEY` to the matching PEM private key. Keep a secure backup of the private key. An installed app trusts the public key from its build, so changing keys requires a planned transition.

Set the desktop version in [the Electron package](apps/electron/package.json) and push the matching stable tag, for example `v0.2.1`. The desktop release workflow builds x64 and ARM64 AppImages, Windows NSIS installers, and macOS DMGs and update ZIPs. It verifies the signed update assets before creating a GitHub release draft.

Run the packaged upgrade checks before publishing the draft. After publishing, check that GitHub Releases offers the right update on each desktop platform. Older versions without the updater need a one-time manual install. Linux `.deb` and `.rpm` packages can still be built with `release.sh` for manual distribution.

If a release has a serious upgrade problem, stop offering it to other users and publish a corrected release with a higher version. The updater only offers newer versions.

## Run from source

For local development (Node.js 22 and pnpm as declared in [`package.json`](package.json)):

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @theia/web dev
```

- **Web:** Open `http://localhost:3000`
- **Desktop:** Run `pnpm start:electron` after `pnpm build`
- **Android:** Run `pnpm --filter @theia/mobile start`

## Desktop downloads and offline playback

In the desktop app, open a movie or select a show episode and choose **Download episode** or **Download season**. The selected source and audio choice are used where available. Open **Downloads** to view the queue, pause, retry, delete, or play saved episodes. The next-episode button prefers a completed local download.

Under **Settings → Downloads**, choose a download folder or enable **Offline mode**. Changing the folder affects new downloads; existing downloads keep their original locations. Offline mode pauses active downloads, opens the saved library, and blocks remote playback, proxy, sync, and update requests. Watch progress stays local and pending Trakt changes sync after offline mode is disabled.

Downloads support MP4 and on-demand HLS (unencrypted or AES-128 with identity keys stored alongside the encrypted segments), including local subtitles and optional poster artwork. Embedded players, live streams, and byte-range HLS downloads are unavailable. HLS master playlists save one video quality and their audio/subtitle renditions. Retrying a paused or failed download starts that episode again; expired source links may require deleting the entry and downloading again from the show page. Download storage is available only in the desktop app.


### Download files

Finished movies are saved under `Movies/Title (year).mp4` in the chosen download folder.
Episodes are saved under `Show/Season 03/Show - S03E04 - Episode title.mp4`.
Segments and resume checkpoints stay in the application data directory while downloading.
Theia combines the selected tracks without re-encoding video or audio, checks the resulting
MP4, and records it before removing staged files. Captions are embedded in the MP4; the player
also keeps private WebVTT copies for offline caption controls.

Existing completed segment folders are converted locally when the updated app starts.
If conversion fails, the original files stay available and Library offers **Retry saving**.
Changing the download directory applies to future downloads.

The desktop build and test commands prepare pinned, checksum-verified FFmpeg/FFprobe tools.
Packaged apps include their target-platform tools and license/source notices; users do not
need a separate media-tool installation. macOS packages include both architectures' notices
so universal packaging can merge the executable files.
