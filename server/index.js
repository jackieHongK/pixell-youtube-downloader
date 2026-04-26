const cors = require("cors");
const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const os = require("node:os");
const {
  bootstrapPaths,
  downloadsDir,
  ensureDir,
  findDenoBinary,
  findFfmpegBinary,
  getYtDlpPath,
  rootDir,
  sanitizeFileName,
} = require("./tooling");
const { createJob, getJob, subscribe, updateJob } = require("./jobs");

bootstrapPaths();

const app = express();
app.use(cors());
app.use(express.json());

const activeProcesses = new Map();

function escapeTemplateValue(value) {
  return String(value).replace(/%/g, "%%");
}

function formatDuration(seconds) {
  if (!seconds || Number.isNaN(Number(seconds))) {
    return "Unknown length";
  }

  const total = Math.floor(Number(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`
    : `${minutes}:${String(remaining).padStart(2, "0")}`;
}

function normalizeFormats(info) {
  const allFormats = info.formats || [];
  const audioOnly = allFormats
    .filter((format) => format.acodec && format.acodec !== "none" && format.vcodec === "none")
    .sort((a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0));

  const candidateVideos = allFormats.filter(
    (format) =>
      format.vcodec &&
      format.vcodec !== "none" &&
      format.protocol !== "mhtml" &&
      format.format_note !== "storyboard",
  );

  const seen = new Set();

  return candidateVideos
    .map((videoFormat) => {
      const progressiveAudio = videoFormat.acodec && videoFormat.acodec !== "none" ? null : pickAudioFormat(audioOnly, videoFormat);
      const audioCodec = progressiveAudio ? progressiveAudio.acodec : videoFormat.acodec || "none";
      const audioFormatId = progressiveAudio ? progressiveAudio.format_id : null;
      const formatId = audioFormatId ? `${videoFormat.format_id}+${audioFormatId}` : videoFormat.format_id;
      const container = pickContainer(videoFormat, progressiveAudio);
      const filesize =
        (videoFormat.filesize || videoFormat.filesize_approx || 0) +
        (progressiveAudio?.filesize || progressiveAudio?.filesize_approx || 0);

      return {
        formatId,
        container,
        videoCodec: videoFormat.vcodec || "none",
        audioCodec,
        qualityLabel:
          videoFormat.format_note ||
          (videoFormat.height ? `${videoFormat.height}p` : videoFormat.resolution || videoFormat.format_id),
        height: videoFormat.height || 0,
        fps: videoFormat.fps || 0,
        filesize,
        note: progressiveAudio ? "merged video + audio" : "progressive",
      };
    })
    .filter((format) => {
      const key = `${format.qualityLabel}-${format.container}-${format.videoCodec}-${format.audioCodec}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .sort((a, b) => {
      if ((b.height || 0) !== (a.height || 0)) {
        return (b.height || 0) - (a.height || 0);
      }

      return (b.fps || 0) - (a.fps || 0);
    });
}

function pickAudioFormat(audioFormats, videoFormat) {
  const preferredExtension = videoFormat.ext === "mp4" ? "m4a" : videoFormat.ext === "webm" ? "webm" : null;
  const sameExt = preferredExtension
    ? audioFormats.filter((format) => format.ext === preferredExtension)
    : [];

  return sameExt[0] || audioFormats[0] || null;
}

function pickContainer(videoFormat, audioFormat) {
  if (!audioFormat || (videoFormat.acodec && videoFormat.acodec !== "none")) {
    return videoFormat.ext || "unknown";
  }

  if (videoFormat.ext === "mp4" && (audioFormat.ext === "m4a" || audioFormat.ext === "mp4")) {
    return "mp4";
  }

  if (videoFormat.ext === "webm" && audioFormat.ext === "webm") {
    return "webm";
  }

  return "mkv";
}

function makeOutputTemplate(fileName) {
  const safe = sanitizeFileName(fileName || "download") || "download";
  return `${escapeTemplateValue(safe)}.%(ext)s`;
}

function parseEta(label) {
  const parts = label.trim().split(":").map(Number);
  if (parts.some(Number.isNaN)) {
    return 0;
  }

  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }

  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }

  return parts[0] || 0;
}

function parseProgressLine(line) {
  const match = line.match(/\[download\]\s+([\d.]+)%.*?at\s+(.+?)\s+ETA\s+(.+)/i);
  if (match) {
    return {
      percent: Number(match[1]),
      speed: match[2].trim(),
      eta: parseEta(match[3]),
      message: line.trim(),
    };
  }

  return {
    message: line.trim(),
  };
}

function runYtDlp(args) {
  const ytDlpPath = getYtDlpPath();
  const ffmpegPath = findFfmpegBinary();
  const denoPath = findDenoBinary();

  if (!fs.existsSync(ytDlpPath)) {
    throw new Error("yt-dlp is not installed yet. Run `npm run install:tools` first.");
  }

  if (!ffmpegPath) {
    throw new Error("FFmpeg is not installed yet. Run `npm run install:tools` first.");
  }

  const runtimeArgs = denoPath ? ["--js-runtimes", `deno:${denoPath}`] : [];

  return spawn(ytDlpPath, [...runtimeArgs, ...args, "--ffmpeg-location", path.dirname(ffmpegPath)], {
    cwd: rootDir,
    windowsHide: true,
  });
}

app.get("/api/health", (req, res) => {
  res.json({
    ytDlpInstalled: fs.existsSync(getYtDlpPath()),
    ffmpegInstalled: Boolean(findFfmpegBinary()),
    denoInstalled: Boolean(findDenoBinary()),
  });
});

app.post("/api/pick-folder", (req, res) => {
  const desktopPath = path.join(os.homedir(), "Downloads");
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = 'Pick a download folder'
$dialog.UseDescriptionForTitle = $true
$dialog.SelectedPath = '${desktopPath.replace(/'/g, "''")}'
if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  Write-Output $dialog.SelectedPath
}
`;

  const child = spawn("powershell", ["-NoProfile", "-STA", "-Command", script], {
    windowsHide: true,
  });

  let stdout = "";
  let stderr = "";

  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });

  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  child.on("close", (code) => {
    if (code !== 0) {
      return res.status(500).json({ error: stderr.trim() || "Folder picker failed." });
    }

    return res.json({ path: stdout.trim() });
  });
});

app.post("/api/inspect", (req, res) => {
  const { url } = req.body || {};

  if (!url) {
    return res.status(400).json({ error: "A YouTube URL is required." });
  }

  let child;
  try {
    child = runYtDlp(["--dump-single-json", "--no-playlist", url]);
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }

  let stdout = "";
  let stderr = "";

  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });

  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  child.on("close", (code) => {
    if (code !== 0) {
      return res.status(500).json({
        error: stderr.trim() || "yt-dlp could not inspect this URL.",
      });
    }

    try {
      const info = JSON.parse(stdout);
      return res.json({
        media: {
          id: info.id,
          title: info.title,
          channel: info.channel || info.uploader || "Unknown channel",
          uploader: info.uploader || "Unknown uploader",
          durationLabel: formatDuration(info.duration),
          thumbnail: info.thumbnail,
          suggestedFileName: sanitizeFileName(info.title || "download"),
        },
        formats: normalizeFormats(info),
      });
    } catch (error) {
      return res.status(500).json({ error: "Could not parse yt-dlp metadata." });
    }
  });
});

app.post("/api/download", (req, res) => {
  const { url, formatId, fileName, savePath } = req.body || {};

  if (!url || !formatId) {
    return res.status(400).json({ error: "URL and format are required." });
  }

  try {
    const targetDir = path.isAbsolute(savePath || "")
      ? ensureDir(savePath)
      : ensureDir(path.join(rootDir, savePath || "downloads"));

    const outputTemplate = path.join(targetDir, makeOutputTemplate(fileName));
    const job = createJob({
      status: "starting",
      targetDir,
      fileName: fileName || "download",
      selectedFormat: formatId,
    });

    const child = runYtDlp([
      "--newline",
      "--progress",
      "--no-playlist",
      "-f",
      formatId,
      "-o",
      outputTemplate,
      url,
    ]);

    activeProcesses.set(job.id, child);

    child.stdout.on("data", (chunk) => {
      const lines = chunk.toString().split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        updateJob(job.id, {
          status: "downloading",
          ...parseProgressLine(line),
        });
      }
    });

    child.stderr.on("data", (chunk) => {
      const message = chunk.toString().trim();
      if (!message) {
        return;
      }

      updateJob(job.id, {
        status: "downloading",
        message,
      });
    });

    child.on("close", (code) => {
      activeProcesses.delete(job.id);

      if (code === 0) {
        updateJob(job.id, {
          status: "completed",
          percent: 100,
          eta: 0,
          message: "Download completed.",
        });
        return;
      }

      const state = getJob(job.id);
      if (state?.status === "cancelled") {
        return;
      }

      updateJob(job.id, {
        status: "error",
        errorMessage: state?.message || "Download failed.",
      });
    });

    return res.status(201).json({ job });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
});

app.delete("/api/download/:jobId", (req, res) => {
  const child = activeProcesses.get(req.params.jobId);
  if (!child) {
    return res.status(404).json({ error: "Download job not found." });
  }

  child.kill("SIGTERM");
  activeProcesses.delete(req.params.jobId);
  updateJob(req.params.jobId, {
    status: "cancelled",
    message: "Download cancelled.",
  });
  return res.status(202).json({ ok: true });
});

app.get("/api/download/:jobId", (req, res) => {
  const job = getJob(req.params.jobId);
  if (!job) {
    return res.status(404).json({ error: "Download job not found." });
  }

  return res.json({ job });
});

app.get("/events/:jobId", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  const jobId = req.params.jobId;
  const current = getJob(jobId);
  if (current) {
    res.write(`data: ${JSON.stringify(current)}\n\n`);
  }

  const unsubscribe = subscribe(jobId, (job) => {
    res.write(`data: ${JSON.stringify(job)}\n\n`);
  });

  req.on("close", () => {
    unsubscribe();
    res.end();
  });
});

app.use(express.static(path.join(rootDir, "dist")));

app.get(/^(?!\/api|\/events).*/, (req, res) => {
  const indexPath = path.join(rootDir, "dist", "index.html");
  if (fs.existsSync(indexPath)) {
    return res.sendFile(indexPath);
  }

  return res.status(404).send("Frontend is not built yet.");
});

app.listen(3030, () => {
  console.log("PopDrop server is listening on http://localhost:3030");
});
