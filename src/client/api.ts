import type { JobStatus, PhotoItem, PlaceData, RenderRequest } from "../shared/types.js";

async function asJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error || `Request failed with ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export function resolvePlace(url: string): Promise<PlaceData> {
  return fetch("/api/place/resolve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  }).then((r) => asJson<PlaceData>(r));
}

export function createManualSession(): Promise<PlaceData> {
  return fetch("/api/place/manual", { method: "POST" }).then((r) => asJson<PlaceData>(r));
}

export function uploadPhoto(sessionId: string, file: File): Promise<PhotoItem> {
  const form = new FormData();
  form.append("sessionId", sessionId);
  form.append("photo", file);
  return fetch("/api/photos/upload", { method: "POST", body: form }).then((r) => asJson<PhotoItem>(r));
}

export function uploadAudio(sessionId: string, file: File): Promise<{ audioId: string }> {
  const form = new FormData();
  form.append("sessionId", sessionId);
  form.append("audio", file);
  return fetch("/api/audio/upload", { method: "POST", body: form }).then((r) => asJson<{ audioId: string }>(r));
}

export function startRender(request: RenderRequest): Promise<{ jobId: string }> {
  return fetch("/api/render", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  }).then((r) => asJson<{ jobId: string }>(r));
}

export function subscribeToJob(jobId: string, onUpdate: (status: JobStatus) => void): () => void {
  const source = new EventSource(`/api/render/${jobId}/events`);
  source.onmessage = (ev) => {
    const status = JSON.parse(ev.data) as JobStatus;
    onUpdate(status);
    if (status.stage === "done" || status.stage === "error") source.close();
  };
  source.onerror = () => source.close();
  return () => source.close();
}
