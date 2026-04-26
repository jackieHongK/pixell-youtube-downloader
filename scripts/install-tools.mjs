import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import { spawn } from "node:child_process";

const rootDir = process.cwd();
const toolsDir = path.join(rootDir, "tools");
const ytDlpDir = path.join(toolsDir, "yt-dlp");
const ffmpegDir = path.join(toolsDir, "ffmpeg");
const denoDir = path.join(toolsDir, "deno");
const tempDir = path.join(toolsDir, "_tmp");

const ytDlpUrl =
  "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
const ffmpegZipUrl =
  "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";
const denoZipUrl =
  "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip";

fs.mkdirSync(ytDlpDir, { recursive: true });
fs.mkdirSync(ffmpegDir, { recursive: true });
fs.mkdirSync(denoDir, { recursive: true });
fs.mkdirSync(tempDir, { recursive: true });

function findOnPath(binaryName) {
  const pathDirs = (process.env.PATH || "").split(path.delimiter);
  const isWin = process.platform === "win32";
  const extensions = isWin
    ? (process.env.PATHEXT || ".EXE;.CMD;.BAT").split(";").map((e) => e.toLowerCase())
    : [""];

  for (const dir of pathDirs) {
    if (!dir) continue;
    const trimmed = dir.replace(/^"|"$/g, "");
    for (const ext of extensions) {
      const candidate = path.join(trimmed, binaryName + ext);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

function hasLocalYtDlp() {
  return fs.existsSync(path.join(ytDlpDir, "yt-dlp.exe"));
}

function hasLocalFfmpeg() {
  if (!fs.existsSync(ffmpegDir)) return false;
  const entries = fs.readdirSync(ffmpegDir, { withFileTypes: true });
  return entries.some(
    (e) => e.isDirectory() && fs.existsSync(path.join(ffmpegDir, e.name, "bin", "ffmpeg.exe")),
  );
}

function hasLocalDeno() {
  if (fs.existsSync(path.join(denoDir, "deno.exe"))) return true;
  if (!fs.existsSync(denoDir)) return false;
  const entries = fs.readdirSync(denoDir, { withFileTypes: true });
  return entries.some((e) => e.isDirectory() && fs.existsSync(path.join(denoDir, e.name, "deno.exe")));
}

function downloadFile(url, targetPath) {
  return new Promise((resolve, reject) => {
    const request = https.get(new URL(url), (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        resolve(downloadFile(response.headers.location, targetPath));
        return;
      }

      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`Request failed for ${url} with status ${response.statusCode}`));
        return;
      }

      const file = fs.createWriteStream(targetPath);
      response.pipe(file);
      file.on("finish", () => {
        file.close();
        resolve();
      });
      file.on("error", reject);
    });

    request.on("error", reject);
  });
}

function runPowerShell(command) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell", ["-NoProfile", "-Command", command], {
      cwd: rootDir,
      stdio: "inherit",
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`PowerShell command failed with code ${code}`));
    });
  });
}

async function install() {
  const ytDlpPath = path.join(ytDlpDir, "yt-dlp.exe");
  const ffmpegZipPath = path.join(tempDir, "ffmpeg-release-essentials.zip");
  const denoZipPath = path.join(tempDir, "deno-x86_64-pc-windows-msvc.zip");

  if (hasLocalYtDlp()) {
    console.log("yt-dlp already installed locally — skipping.");
  } else if (findOnPath("yt-dlp")) {
    console.log(`yt-dlp found on PATH (${findOnPath("yt-dlp")}) — skipping local install.`);
  } else {
    console.log("Downloading yt-dlp.exe...");
    await downloadFile(ytDlpUrl, ytDlpPath);
  }

  if (hasLocalFfmpeg()) {
    console.log("FFmpeg already installed locally — skipping.");
  } else if (findOnPath("ffmpeg")) {
    console.log(`FFmpeg found on PATH (${findOnPath("ffmpeg")}) — skipping local install.`);
  } else {
    console.log("Downloading FFmpeg essentials build...");
    await downloadFile(ffmpegZipUrl, ffmpegZipPath);
    console.log("Extracting FFmpeg...");
    await runPowerShell(
      `Expand-Archive -LiteralPath '${ffmpegZipPath}' -DestinationPath '${ffmpegDir}' -Force`,
    );
  }

  if (hasLocalDeno()) {
    console.log("Deno already installed locally — skipping.");
  } else if (findOnPath("deno")) {
    console.log(`Deno found on PATH (${findOnPath("deno")}) — skipping local install.`);
  } else {
    console.log("Downloading Deno runtime...");
    await downloadFile(denoZipUrl, denoZipPath);
    console.log("Extracting Deno...");
    await runPowerShell(
      `Expand-Archive -LiteralPath '${denoZipPath}' -DestinationPath '${denoDir}' -Force`,
    );
  }

  console.log("Tool installation complete.");
}

install().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
