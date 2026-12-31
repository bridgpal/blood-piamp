# PiAmp

A self-hosted music player for the folders you already have. PiAmp streams files from a read-only music directory to your browser. The server runs [Blood](https://github.com/anomalyco/blood), and the interface uses Blood UI compiled to WebAssembly.

![PiAmp showing eight albums with original sample covers, library search and playback controls](docs/albums.png)

*The Albums view with a fictional library. Bring your own music.*

## How it works

- Browse album covers, search filenames, and play a single track or the rest of an album.
- Keep listening as you move between the library and Now Playing. The visualizer responds to live audio in the browser.
- Scroll large collections with a grid that renders the visible items and a small buffer.
- Run without a database, a startup scan, a cloud service or a Node.js server.

PiAmp reads folders on demand. Browsing uses filenames and folder artwork. New requests for track tags and embedded artwork wait until playback starts. Playback uses browser codecs and HTTP byte ranges for seeking. PiAmp does not transcode files.

## Quick start

Install [Blood 0.0.28](https://github.com/anomalyco/blood/releases/tag/v0.0.28), Git, Python 3, Clang and LLD with `wasm-ld`. On macOS, the build script looks for Homebrew's `llvm` and `lld` packages. If you already use a different Blood version, run `blood toolchain install 0.0.28`. The workspace selects the pinned version.

```sh
git clone https://github.com/bridgpal/blood-piamp.git
cd blood-piamp
scripts/build-blood.sh
```

Point `PIAMP_MUSIC_DIR` at the **parent** of `Albums` and `Singles`. Only those two top-level folders are available through the app.

```text
Music/
├── Albums/
│   └── Aster Pier - Daybreak/
│       ├── cover.jpg
│       ├── 01 - Morning Light.flac
│       └── 02 - Eastbound.flac
└── Singles/
    └── Hazel Point - Night Ferry.mp3
```

```sh
PIAMP_MUSIC_DIR="$HOME/Music" target/blood/piamp
```

Open [127.0.0.1:3030](http://127.0.0.1:3030). Run the server from the repository root so it can find the web assets. Hidden files and symbolic links are excluded.

**Access is local by default.** PiAmp has no built-in authentication. Anyone who can reach the server can browse and stream your library. Keep the loopback binding unless you have configured access controls for your network. Give the server read-only access to your music.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `PIAMP_MUSIC_DIR` | Required | Existing music directory |
| `PIAMP_LISTEN` | `127.0.0.1:3030` | IPv4 address and port |
| `PIAMP_WEB_DIR` | `target/blood/web` | Built client files |

## Album titles and artwork

Name a folder `Artist - Album` to show the artist and album separately. If the tracks share a consistent prefix and run in order from 1, PiAmp can display `Aster Pier - Daybreak - 02 - Eastbound.flac` as **02** and **Eastbound**. If the sequence has gaps or mixed naming, PiAmp keeps the original filenames without extensions. You can always search by filename.

For predictable cover art, put `folder.jpg` or `cover.jpg` in the album folder. PiAmp also recognizes common names such as `front.png` and `album.webp`. If no name matches, it uses the only supported image in the folder. Disc subfolders can share the parent album’s cover.

## Player controls

Click an album to see its tracks, or use the play button on the cover to start listening. Selecting a track in Singles plays that song only. Selecting an album track plays through the end of the album. Click the bottom player to open Now Playing. Recent albums and player preferences stay in your browser.

| Key | Action |
| --- | --- |
| Space | Play or pause |
| J / K | Previous / next |
| / | Search the current folder |
| Esc | Close search or Now Playing |

On supported lock screens, PiAmp offers Previous and Next for a sequence of tracks, or time skips for a standalone song. Both support seeking once the browser loads the timeline. Available controls vary by browser and operating system.

Use your browser’s Back and Forward controls to revisit Albums, Singles, folders and Now Playing. PiAmp remembers the filter and scroll position for recent visits in the current tab. Playback continues as you browse. Reloading reopens the folder without starting audio.

## Raspberry Pi and Docker

For a 64-bit Raspberry Pi running Linux, [build an ARM64 Docker image](docs/arm64.md) on your development machine and transfer it to the Pi. The image contains the server and local web assets. Mount the music folder read-only at runtime.

## Development

| Directory | Responsibility |
| --- | --- |
| [blood/core](blood/core) | Shared library types and path handling |
| [blood/server](blood/server) | HTTP, directory listings, range streaming, tags and artwork |
| [blood/client](blood/client) | Blood UI declarations, navigation, playback state and visible rows |
| [web](web) | Browser audio, Media Session, canvas, DOM updates and styles |

Rebuild after changing the client or server. Node.js is only needed for JavaScript and browser tests.

```sh
blood check
blood lint blood/core blood/server blood/client
blood test blood/core blood/server blood/client
node --test tests/*.test.cjs
```

For the optional browser suite, build PiAmp first, then install Playwright and Chromium locally.

```sh
npm install --no-save --package-lock=false playwright@1.57.0
npx playwright install chromium
scripts/test-browser.sh
```

The browser tests start a temporary server on port 3031 with generated silent WAV files and synthetic folders. They exercise playback, seeking, retry behavior, scrolling, search and responsive layouts without using your music.

## License

PiAmp is distributed under the [MIT License](LICENSE). See [LICENSES](LICENSES) for third-party notices, including Blood, Lucide icons and the ARM64 runtime components.
