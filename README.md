# PopDrop

Casual browser GUI for `yt-dlp` with local tool installation inside the project.

## Stack

- React + Vite frontend
- Express backend
- Local `yt-dlp`, `FFmpeg`, and `Deno` binaries in `tools/`

## Features

- Paste a YouTube URL and inspect downloadable video formats
- View resolution, video codec, audio codec, and final container
- Edit the output file name
- Choose a download folder with a Windows folder picker or manual path entry
- Watch live download progress updates
- See backend error messages when a download fails

## Run

### Quick start (Windows)

Double-click `start.bat`. It checks for Node.js, runs `npm install` and the frontend build on first launch, downloads any missing tools (skipping `yt-dlp` / `ffmpeg` / `deno` already on your `PATH` or in `tools/`), then opens `http://localhost:3030` in your browser.

Prerequisite: **Node.js LTS** from <https://nodejs.org/>.

### Manual / development

```bash
npm install
npm run install:tools
npm run dev
```

Dev mode — frontend: `http://localhost:5173`, backend: `http://localhost:3030`.

## Notes

- `yt-dlp`, `FFmpeg`, and `Deno` are auto-located in this order: local `tools/` folder → system `PATH`. Anything already on `PATH` is reused, nothing extra is downloaded.
- `Deno` is used so newer YouTube extraction keeps full format support.
- Default downloads go to the local `downloads/` folder.
