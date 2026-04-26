import { useEffect, useMemo, useRef, useState } from "react";

const defaultSavePath = "downloads";

function formatFileSize(bytes) {
  if (!bytes || Number.isNaN(Number(bytes))) {
    return "Unknown";
  }

  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = Number(bytes);
  let unit = 0;

  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }

  return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function formatEta(seconds) {
  if (!seconds || Number.isNaN(Number(seconds))) {
    return "Calculating";
  }

  const total = Math.max(0, Math.floor(Number(seconds)));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

function prettifyCodec(codec) {
  if (!codec || codec === "none") {
    return "None";
  }

  return codec
    .replace(/\..*/, "")
    .replace(/([a-z])([0-9])/gi, "$1 $2")
    .toUpperCase();
}

function App() {
  const [url, setUrl] = useState("");
  const [savePath, setSavePath] = useState(defaultSavePath);
  const [fileName, setFileName] = useState("");
  const [meta, setMeta] = useState(null);
  const [formats, setFormats] = useState([]);
  const [selectedFormatId, setSelectedFormatId] = useState("");
  const [status, setStatus] = useState("idle");
  const [busyMessage, setBusyMessage] = useState("");
  const [error, setError] = useState("");
  const [job, setJob] = useState(null);
  const [health, setHealth] = useState(null);
  const eventSourceRef = useRef(null);

  const selectedFormat = useMemo(
    () => formats.find((item) => item.formatId === selectedFormatId) ?? null,
    [formats, selectedFormatId],
  );

  useEffect(() => () => eventSourceRef.current?.close(), []);

  useEffect(() => {
    fetch("/api/health")
      .then((response) => response.json())
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  async function inspectUrl() {
    setStatus("inspecting");
    setBusyMessage("Reading available formats...");
    setError("");
    setMeta(null);
    setFormats([]);
    setSelectedFormatId("");
    setJob(null);

    try {
      const response = await fetch("/api/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || "Unable to inspect the URL.");
      }

      setMeta(payload.media);
      setFormats(payload.formats);
      setSelectedFormatId(payload.formats[0]?.formatId ?? "");
      setFileName(payload.media.suggestedFileName);
      setStatus("ready");
      setBusyMessage("");
    } catch (inspectError) {
      setError(inspectError.message);
      setStatus("error");
      setBusyMessage("");
    }
  }

  async function startDownload() {
    if (!selectedFormatId) {
      setError("Pick a format first.");
      return;
    }

    setStatus("starting");
    setBusyMessage("Starting download...");
    setError("");

    try {
      const response = await fetch("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url,
          savePath,
          fileName,
          formatId: selectedFormatId,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || "Unable to start the download.");
      }

      setJob(payload.job);
      setStatus("downloading");
      setBusyMessage("");
      subscribeToJob(payload.job.id);
    } catch (downloadError) {
      setError(downloadError.message);
      setStatus("error");
      setBusyMessage("");
    }
  }

  async function cancelDownload() {
    if (!job?.id) {
      return;
    }

    await fetch(`/api/download/${job.id}`, { method: "DELETE" });
  }

  async function browseFolder() {
    try {
      const response = await fetch("/api/pick-folder", { method: "POST" });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || "Could not open the folder picker.");
      }

      if (payload.path) {
        setSavePath(payload.path);
      }
    } catch (folderError) {
      setError(folderError.message);
    }
  }

  function subscribeToJob(jobId) {
    eventSourceRef.current?.close();
    const source = new EventSource(`/events/${jobId}`);
    eventSourceRef.current = source;

    source.onmessage = (event) => {
      const payload = JSON.parse(event.data);
      setJob(payload);

      if (payload.status === "completed") {
        setStatus("completed");
        source.close();
      }

      if (payload.status === "error") {
        setStatus("error");
        setError(payload.errorMessage || "Download failed.");
        source.close();
      }

      if (payload.status === "cancelled") {
        setStatus("idle");
        source.close();
      }
    };

    source.onerror = () => source.close();
  }

  const canInspect = url.trim().length > 0 && status !== "inspecting";
  const canDownload =
    status !== "inspecting" &&
    status !== "starting" &&
    status !== "downloading" &&
    selectedFormatId;

  return (
    <div className="app-shell">
      <div className="backdrop blob-a" />
      <div className="backdrop blob-b" />
      <main className="layout">
        <section className="hero-card">
          <div className="hero-copy">
            <span className="eyebrow">Cute little downloader</span>
            <h1>PopDrop</h1>
            <p>
              Paste a YouTube link, scan every downloadable format, tweak the
              file name, and watch the download move in real time.
            </p>
          </div>
          <div className="hero-badge">
            <span>yt-dlp inside</span>
            <strong>Clean. Bright. Easy.</strong>
            {health && (
              <small>
                Tools: {health.ytDlpInstalled ? "yt-dlp" : "--"} /{" "}
                {health.ffmpegInstalled ? "FFmpeg" : "--"} /{" "}
                {health.denoInstalled ? "Deno" : "--"}
              </small>
            )}
          </div>
        </section>

        <section className="panel input-panel">
          <label className="field">
            <span>YouTube URL</span>
            <input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://www.youtube.com/watch?v=..."
            />
          </label>

          <div className="action-row">
            <button className="primary-button" onClick={inspectUrl} disabled={!canInspect}>
              {status === "inspecting" ? "Scanning..." : "Fetch Formats"}
            </button>
            {busyMessage && <p className="hint">{busyMessage}</p>}
          </div>

          {error && <div className="error-banner">{error}</div>}
        </section>

        <div className="content-grid">
          <section className="panel">
            <div className="section-heading">
              <h2>Format Picker</h2>
              <span>{formats.length ? `${formats.length} options` : "No data yet"}</span>
            </div>

            {meta ? (
              <>
                <div className="meta-card">
                  <img src={meta.thumbnail} alt="" />
                  <div>
                    <h3>{meta.title}</h3>
                    <p>{meta.channel}</p>
                    <div className="meta-pills">
                      <span>{meta.durationLabel}</span>
                      <span>{meta.uploader}</span>
                    </div>
                  </div>
                </div>

                <div className="formats-list">
                  {formats.map((format) => (
                    <button
                      key={format.formatId}
                      className={`format-card ${
                        selectedFormatId === format.formatId ? "selected" : ""
                      }`}
                      onClick={() => setSelectedFormatId(format.formatId)}
                    >
                      <div>
                        <strong>{format.qualityLabel}</strong>
                        <span>{format.container.toUpperCase()}</span>
                      </div>
                      <div>
                        <span>{prettifyCodec(format.videoCodec)}</span>
                        <span>{prettifyCodec(format.audioCodec)}</span>
                      </div>
                      <div>
                        <span>{formatFileSize(format.filesize)}</span>
                        <span>{format.note}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <div className="empty-state">
                <p>Formats will appear here after you inspect a video.</p>
              </div>
            )}
          </section>

          <section className="panel side-panel">
            <div className="section-heading">
              <h2>Download Setup</h2>
              <span>{selectedFormat ? selectedFormat.formatId : "Pick one"}</span>
            </div>

            <label className="field">
              <span>Save Folder</span>
              <div className="path-row">
                <input
                  value={savePath}
                  onChange={(event) => setSavePath(event.target.value)}
                  placeholder="downloads"
                />
                <button className="secondary-button mini-button" onClick={browseFolder}>
                  Browse
                </button>
              </div>
            </label>

            <label className="field">
              <span>File Name</span>
              <input
                value={fileName}
                onChange={(event) => setFileName(event.target.value)}
                placeholder="My cute download"
              />
            </label>

            {selectedFormat && (
              <div className="summary-card">
                <h3>Selected Format</h3>
                <p>{selectedFormat.qualityLabel}</p>
                <p>
                  {prettifyCodec(selectedFormat.videoCodec)} +{" "}
                  {prettifyCodec(selectedFormat.audioCodec)}
                </p>
                <p>{selectedFormat.container.toUpperCase()}</p>
              </div>
            )}

            <div className="action-stack">
              <button className="primary-button" onClick={startDownload} disabled={!canDownload}>
                {status === "downloading" ? "Downloading..." : "Start Download"}
              </button>
              {status === "downloading" && (
                <button className="secondary-button" onClick={cancelDownload}>
                  Cancel
                </button>
              )}
            </div>

            <div className="progress-card">
              <div className="progress-head">
                <strong>
                  {job?.status === "completed"
                    ? "Done"
                    : job?.status === "downloading"
                      ? "Downloading"
                      : "Waiting"}
                </strong>
                <span>{job?.percent ? `${job.percent}%` : "0%"}</span>
              </div>
              <div className="progress-bar">
                <div
                  className="progress-fill"
                  style={{ width: `${Number(job?.percent || 0)}%` }}
                />
              </div>
              <div className="progress-meta">
                <span>{job?.speed || "Speed --"}</span>
                <span>{job?.eta ? `ETA ${formatEta(job.eta)}` : "ETA --"}</span>
              </div>
              <p className="progress-status">
                {job?.message || "Nothing is downloading yet."}
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

export default App;
