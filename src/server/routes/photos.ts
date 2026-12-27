import { Router } from "express";
import multer from "multer";
import type { AppDeps } from "../app.js";
import { validatePhotoUpload, validateAudioUpload, InvalidUploadError } from "../lib/upload/validateUpload.js";
import { InvalidSessionError } from "../lib/sessions/sessionStore.js";
import type { PhotoItem } from "../../shared/types.js";

const uploadPhoto = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const uploadAudio = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024 } });

export function createPhotosRouter(deps: AppDeps): Router {
  const router = Router();

  router.post("/photos/upload", uploadPhoto.single("photo"), async (req, res) => {
    const sessionId = req.body?.sessionId;
    if (typeof sessionId !== "string") {
      res.status(400).json({ error: "Missing 'sessionId'" });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: "Missing 'photo' file" });
      return;
    }
    try {
      const format = validatePhotoUpload(req.file.buffer);
      const fileName = await deps.sessionStore.savePhotoBuffer(sessionId, req.file.buffer, format);
      const photo: PhotoItem = {
        id: fileName,
        url: `/session/${sessionId}/photos/${fileName}`,
        selected: true,
        source: "uploaded",
      };
      res.json(photo);
    } catch (e) {
      if (e instanceof InvalidUploadError || e instanceof InvalidSessionError) {
        res.status(400).json({ error: e.message });
      } else {
        res.status(500).json({ error: "Upload failed" });
      }
    }
  });

  router.post("/audio/upload", uploadAudio.single("audio"), async (req, res) => {
    const sessionId = req.body?.sessionId;
    if (typeof sessionId !== "string") {
      res.status(400).json({ error: "Missing 'sessionId'" });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: "Missing 'audio' file" });
      return;
    }
    try {
      const format = validateAudioUpload(req.file.buffer);
      const fileName = await deps.sessionStore.saveAudioBuffer(sessionId, req.file.buffer, format);
      res.json({ audioId: fileName });
    } catch (e) {
      if (e instanceof InvalidUploadError || e instanceof InvalidSessionError) {
        res.status(400).json({ error: e.message });
      } else {
        res.status(500).json({ error: "Upload failed" });
      }
    }
  });

  return router;
}
