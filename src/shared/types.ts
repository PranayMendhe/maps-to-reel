// Types shared between the server and the browser client.
// No runtime imports here — this file is erased at build time on both sides.

export type FetchMode = "places_api" | "playwright" | "manual";

export interface PhotoItem {
  id: string;
  /** Relative URL the browser can load this photo from, e.g. /session/<id>/photos/<file> */
  url: string;
  width?: number;
  height?: number;
  selected: boolean;
  source: "fetched" | "uploaded";
}

export interface PlaceData {
  name: string;
  rating: number | null;
  reviewCount: number | null;
  category: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  placeId: string | null;
  cid: string | null;
  fetchMode: FetchMode;
  warning: string | null;
  photos: PhotoItem[];
  sessionId: string;
}

export type VideoFormat = "vertical" | "landscape";
export type TransitionStyle = "crossfade" | "slide";
export type AudioMode = "none" | "ambient" | "upload" | "tts";

export interface OverlayOptions {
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
}

export interface RenderRequest {
  sessionId: string;
  photoIds: string[];
  format: VideoFormat;
  secondsPerPhoto: number;
  transition: TransitionStyle;
  overlay: OverlayOptions;
  audioMode: AudioMode;
  /** Required when audioMode === "upload": id of a file previously uploaded via /api/audio/upload. */
  audioId?: string;
  ttsScript?: string;
}

export type JobStage =
  | "queued"
  | "preparing"
  | "overlay"
  | "rendering"
  | "muxing"
  | "done"
  | "error";

export interface JobStatus {
  id: string;
  stage: JobStage;
  progress: number; // 0..1
  message: string;
  error?: string;
  downloadUrl?: string;
}
