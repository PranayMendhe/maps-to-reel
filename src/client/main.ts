import type { AudioMode, PhotoItem, TransitionStyle, VideoFormat } from "../shared/types.js";
import { resolvePlace, createManualSession, uploadPhoto, uploadAudio, startRender, subscribeToJob } from "./api.js";
import { fetchModeLabel } from "./fetchModeLabel.js";

interface AppState {
  sessionId: string | null;
  photos: PhotoItem[];
  format: VideoFormat;
  secondsPerPhoto: number;
  transition: TransitionStyle;
  overlay: {
    showName: boolean;
    showRatingBadge: boolean;
    showCategory: boolean;
    showAddress: boolean;
    name: string;
    category: string;
    address: string;
    rating: number | null;
    reviewCount: number | null;
    introCaption: string;
    outroCaption: string;
  };
  audioMode: AudioMode;
  audioId: string | null;
  ttsScript: string;
}

const state: AppState = {
  sessionId: null,
  photos: [],
  format: "vertical",
  secondsPerPhoto: 3.5,
  transition: "crossfade",
  overlay: {
    showName: true,
    showRatingBadge: true,
    showCategory: true,
    showAddress: true,
    name: "",
    category: "",
    address: "",
    rating: null,
    reviewCount: null,
    introCaption: "",
    outroCaption: "",
  },
  audioMode: "none",
  audioId: null,
  ttsScript: "",
};

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

// ---------- Step navigation ----------

function goStep(n: number): void {
  for (let i = 1; i <= 4; i++) {
    const panel = document.querySelector(`[data-step-panel="${i}"]`) as HTMLElement;
    panel.hidden = i !== n;
    const pill = document.querySelector(`.step-pill[data-step="${i}"]`) as HTMLElement;
    pill.classList.toggle("active", i === n);
    pill.classList.toggle("complete", i < n);
  }
}

document.querySelectorAll("[data-nav]").forEach((btn) => {
  btn.addEventListener("click", () => goStep(Number((btn as HTMLElement).dataset.nav)));
});

// ---------- Step 1: fetch place ----------

const fetchStatus = $<HTMLDivElement>("fetch-status");

function setStatus(el: HTMLElement, message: string, kind: "" | "error" | "success" = "") {
  el.textContent = message;
  el.className = `status-line ${kind}`.trim();
}

$<HTMLButtonElement>("fetch-btn").addEventListener("click", async () => {
  const url = $<HTMLInputElement>("maps-url").value.trim();
  if (!url) {
    setStatus(fetchStatus, "Paste a Google Maps link first.", "error");
    return;
  }
  const btn = $<HTMLButtonElement>("fetch-btn");
  btn.disabled = true;
  setStatus(fetchStatus, "Fetching place details...");
  try {
    const place = await resolvePlace(url);
    applyPlaceData(place);
    const modeLabel = `Fetched via ${fetchModeLabel(place.fetchMode)}`;
    setStatus(fetchStatus, [modeLabel, place.warning].filter(Boolean).join(" — "), place.warning ? "error" : "success");
    renderGallery();
    renderPlaceSummary(place.fetchMode);
    goStep(2);
  } catch (e) {
    setStatus(fetchStatus, (e as Error).message, "error");
  } finally {
    btn.disabled = false;
  }
});

$<HTMLButtonElement>("manual-btn").addEventListener("click", async () => {
  setStatus(fetchStatus, "Starting manual session...");
  try {
    const place = await createManualSession();
    applyPlaceData(place);
    setStatus(fetchStatus, "Manual session ready.", "success");
    renderGallery();
    renderPlaceSummary(place.fetchMode);
    goStep(2);
  } catch (e) {
    setStatus(fetchStatus, (e as Error).message, "error");
  }
});

function applyPlaceData(place: Awaited<ReturnType<typeof resolvePlace>>): void {
  state.sessionId = place.sessionId;
  state.photos = place.photos;
  state.overlay.name = place.name || "";
  state.overlay.category = place.category || "";
  state.overlay.address = place.address || "";
  state.overlay.rating = place.rating;
  state.overlay.reviewCount = place.reviewCount;
  $<HTMLInputElement>("ov-name").value = state.overlay.name;
  $<HTMLInputElement>("ov-category").value = state.overlay.category;
  $<HTMLInputElement>("ov-address").value = state.overlay.address;
  $<HTMLInputElement>("ov-rating").value = state.overlay.rating !== null ? String(state.overlay.rating) : "";
  $<HTMLInputElement>("ov-review-count").value = state.overlay.reviewCount !== null ? String(state.overlay.reviewCount) : "";
}

function renderPlaceSummary(mode: string): void {
  const el = $<HTMLDivElement>("place-summary");
  const label = fetchModeLabel(mode);
  if (!state.overlay.name) {
    el.innerHTML = `<span class="badge">${label}</span><span class="meta">No place data yet — add photos and fill in details manually.</span>`;
    return;
  }
  const ratingText =
    state.overlay.rating !== null
      ? `★ ${state.overlay.rating.toFixed(1)}${state.overlay.reviewCount !== null ? ` (${state.overlay.reviewCount.toLocaleString()})` : ""}`
      : "";
  el.innerHTML = `
    <span class="badge">${label}</span>
    <div>
      <div class="name">${escapeText(state.overlay.name)}</div>
      <div class="meta">${[ratingText, state.overlay.category, state.overlay.address].filter(Boolean).map(escapeText).join(" · ")}</div>
    </div>
  `;
}

function escapeText(s: string): string {
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

// ---------- Step 2: photo gallery ----------

const gallery = $<HTMLDivElement>("gallery");
let dragIndex: number | null = null;

function renderGallery(): void {
  gallery.innerHTML = "";
  state.photos.forEach((photo, index) => {
    const card = document.createElement("div");
    card.className = `photo-card${photo.selected ? " selected" : ""}`;
    card.draggable = true;
    card.dataset.index = String(index);

    card.innerHTML = `
      <img src="${photo.url}" alt="" />
      <div class="order-badge">${index + 1}</div>
      <input type="checkbox" class="select-box" ${photo.selected ? "checked" : ""} />
      <div class="reorder-btns">
        <button data-action="up" title="Move earlier">↑</button>
        <button data-action="down" title="Move later">↓</button>
      </div>
      <button class="remove-btn" data-action="remove" title="Remove">✕</button>
    `;

    card.querySelector(".select-box")!.addEventListener("change", (e) => {
      photo.selected = (e.target as HTMLInputElement).checked;
    });
    card.querySelector('[data-action="up"]')!.addEventListener("click", () => moveTo(index, index - 1));
    card.querySelector('[data-action="down"]')!.addEventListener("click", () => moveTo(index, index + 1));
    card.querySelector('[data-action="remove"]')!.addEventListener("click", () => {
      state.photos.splice(index, 1);
      renderGallery();
    });

    card.addEventListener("dragstart", () => {
      dragIndex = index;
      card.classList.add("dragging");
    });
    card.addEventListener("dragend", () => card.classList.remove("dragging"));
    card.addEventListener("dragover", (e) => e.preventDefault());
    card.addEventListener("drop", (e) => {
      e.preventDefault();
      if (dragIndex !== null && dragIndex !== index) moveTo(dragIndex, index);
      dragIndex = null;
    });

    gallery.appendChild(card);
  });
}

function moveTo(from: number, to: number): void {
  if (to < 0 || to >= state.photos.length) return;
  const [item] = state.photos.splice(from, 1);
  state.photos.splice(to, 0, item!);
  renderGallery();
}

$<HTMLInputElement>("add-photos-input").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  if (!state.sessionId || files.length === 0) return;
  const status = $<HTMLSpanElement>("gallery-status");
  setStatus(status, `Uploading ${files.length} photo(s)...`);
  for (const file of files) {
    try {
      const photo = await uploadPhoto(state.sessionId, file);
      state.photos.push(photo);
    } catch (err) {
      setStatus(status, (err as Error).message, "error");
    }
  }
  renderGallery();
  setStatus(status, "Done.", "success");
  input.value = "";
});

$<HTMLButtonElement>("to-step-3").addEventListener("click", () => goStep(3));

// ---------- Step 3: customization ----------

document.querySelectorAll<HTMLButtonElement>("#format-toggle .toggle-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.format = btn.dataset.format as VideoFormat;
    document.querySelectorAll("#format-toggle .toggle-btn").forEach((b) => b.classList.toggle("active", b === btn));
  });
});

document.querySelectorAll<HTMLButtonElement>("#transition-toggle .toggle-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.transition = btn.dataset.transition as TransitionStyle;
    document.querySelectorAll("#transition-toggle .toggle-btn").forEach((b) => b.classList.toggle("active", b === btn));
  });
});

$<HTMLInputElement>("seconds-slider").addEventListener("input", (e) => {
  state.secondsPerPhoto = Number((e.target as HTMLInputElement).value);
  $<HTMLSpanElement>("seconds-value").textContent = state.secondsPerPhoto.toFixed(1);
});

$<HTMLInputElement>("ov-show-name").addEventListener("change", (e) => (state.overlay.showName = (e.target as HTMLInputElement).checked));
$<HTMLInputElement>("ov-show-rating").addEventListener("change", (e) => (state.overlay.showRatingBadge = (e.target as HTMLInputElement).checked));
$<HTMLInputElement>("ov-show-category").addEventListener("change", (e) => (state.overlay.showCategory = (e.target as HTMLInputElement).checked));
$<HTMLInputElement>("ov-show-address").addEventListener("change", (e) => (state.overlay.showAddress = (e.target as HTMLInputElement).checked));
$<HTMLInputElement>("ov-name").addEventListener("input", (e) => (state.overlay.name = (e.target as HTMLInputElement).value));
$<HTMLInputElement>("ov-category").addEventListener("input", (e) => (state.overlay.category = (e.target as HTMLInputElement).value));
$<HTMLInputElement>("ov-address").addEventListener("input", (e) => (state.overlay.address = (e.target as HTMLInputElement).value));
$<HTMLInputElement>("ov-rating").addEventListener("input", (e) => {
  const v = (e.target as HTMLInputElement).value;
  state.overlay.rating = v === "" ? null : Number(v);
});
$<HTMLInputElement>("ov-review-count").addEventListener("input", (e) => {
  const v = (e.target as HTMLInputElement).value;
  state.overlay.reviewCount = v === "" ? null : Number(v);
});
$<HTMLInputElement>("ov-intro").addEventListener("input", (e) => (state.overlay.introCaption = (e.target as HTMLInputElement).value));
$<HTMLInputElement>("ov-outro").addEventListener("input", (e) => (state.overlay.outroCaption = (e.target as HTMLInputElement).value));

document.querySelectorAll<HTMLButtonElement>("#audio-toggle .toggle-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.audioMode = btn.dataset.audio as AudioMode;
    document.querySelectorAll("#audio-toggle .toggle-btn").forEach((b) => b.classList.toggle("active", b === btn));
    $<HTMLDivElement>("audio-upload-row").hidden = state.audioMode !== "upload";
    $<HTMLDivElement>("tts-row").hidden = state.audioMode !== "tts";
  });
});

$<HTMLInputElement>("audio-file-input").addEventListener("change", async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  const status = $<HTMLSpanElement>("audio-upload-status");
  if (!file || !state.sessionId) return;
  setStatus(status, "Uploading audio...");
  try {
    const result = await uploadAudio(state.sessionId, file);
    state.audioId = result.audioId;
    setStatus(status, `Uploaded: ${file.name}`, "success");
  } catch (err) {
    setStatus(status, (err as Error).message, "error");
  }
});

$<HTMLTextAreaElement>("tts-script").addEventListener("input", (e) => {
  state.ttsScript = (e.target as HTMLTextAreaElement).value;
});

$<HTMLButtonElement>("to-step-4").addEventListener("click", () => goStep(4));

// ---------- Step 4: render ----------

$<HTMLButtonElement>("render-btn").addEventListener("click", async () => {
  if (!state.sessionId) return;
  const selected = state.photos.filter((p) => p.selected);
  const renderBtn = $<HTMLButtonElement>("render-btn");
  if (selected.length === 0) {
    alert("Select at least one photo first.");
    return;
  }

  renderBtn.disabled = true;
  const progressWrap = $<HTMLDivElement>("render-progress");
  const fill = $<HTMLDivElement>("progress-fill");
  const pct = $<HTMLDivElement>("progress-pct");
  const log = $<HTMLDivElement>("stage-log");
  progressWrap.hidden = false;
  fill.style.width = "0%";
  pct.textContent = "0%";
  log.innerHTML = "";

  try {
    const { jobId } = await startRender({
      sessionId: state.sessionId,
      photoIds: selected.map((p) => p.id),
      format: state.format,
      secondsPerPhoto: state.secondsPerPhoto,
      transition: state.transition,
      overlay: state.overlay,
      audioMode: state.audioMode,
      audioId: state.audioId ?? undefined,
      ttsScript: state.ttsScript || undefined,
    });

    subscribeToJob(jobId, (status) => {
      const percent = Math.round(status.progress * 100);
      fill.style.width = `${percent}%`;
      pct.textContent = `${percent}%`;
      const line = document.createElement("div");
      line.className = "line";
      line.textContent = `[${status.stage}] ${status.message}`;
      log.appendChild(line);
      log.scrollTop = log.scrollHeight;

      if (status.stage === "done" && status.downloadUrl) {
        const resultWrap = $<HTMLDivElement>("render-result");
        const video = $<HTMLVideoElement>("result-video");
        const link = $<HTMLAnchorElement>("download-link");
        video.src = status.downloadUrl;
        link.href = status.downloadUrl;
        resultWrap.hidden = false;
        renderBtn.disabled = false;
      } else if (status.stage === "error") {
        const line2 = document.createElement("div");
        line2.className = "line";
        line2.style.color = "#ff6b6b";
        line2.textContent = status.error || "Render failed.";
        log.appendChild(line2);
        renderBtn.disabled = false;
      }
    });
  } catch (e) {
    alert((e as Error).message);
    renderBtn.disabled = false;
  }
});
