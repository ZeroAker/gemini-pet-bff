from __future__ import annotations

import json
import logging
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from vision.capture import GpuScreenCapturer
from vision.config import VisionSettings, load_vision_settings
from vision.privacy import evaluate_privacy
from vision.vlm_client import LocalVlmClient

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("vision.server")


class VisionServiceContext:
    def __init__(self, root: Path) -> None:
        self.settings: VisionSettings = load_vision_settings(root)
        self.capturer = GpuScreenCapturer(self.settings.capture)
        self.vlm = LocalVlmClient(self.settings.vlm)

    def close(self) -> None:
        self.capturer.close()
        self.vlm.close()

    def handle_capture(self, body: dict[str, Any]) -> dict[str, Any]:
        t0 = time.perf_counter()
        mode = str(body.get("mode") or "local_vlm").strip()
        user_prompt = str(body.get("userPrompt") or body.get("user_prompt") or "")
        detail = bool(body.get("detail", True))
        crop_mode = body.get("crop_mode")
        extra_kw = body.get("privacy_keywords") if isinstance(body.get("privacy_keywords"), list) else None

        decision = evaluate_privacy(self.settings.privacy, extra_keywords=extra_kw)
        if decision.blocked:
            return {
                "ok": False,
                "blocked": True,
                "reason": decision.reason,
                "app_title": decision.foreground_title,
                "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            }

        img = self.capturer.capture(
            decision,
            detail=detail,
            crop_mode_override=str(crop_mode) if crop_mode else None,
            check_diff=False,
        )

        # If caller explicitly requests cloud_vision, return the privacy-cropped JPEG without running local VLM
        if mode == "cloud_vision":
            return {
                "ok": True,
                "source": "cloud_vision",
                "app_title": decision.foreground_title,
                "image_base64": img.jpeg_b64,
                "image_mime": "image/jpeg",
                "resolution": f"{img.width}x{img.height}",
                "crop_applied": img.crop_applied,
                "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            }

        parsed, vlm_ms = self.vlm.analyze_capture(img.jpeg_b64, decision.foreground_title, user_prompt)
        total_ms = (time.perf_counter() - t0) * 1000.0
        logger.info(
            "capture [%dms | cap=%.1fms vlm=%.0fms | %dx%d crop=%s] app=%r",
            int(total_ms),
            img.capture_ms,
            vlm_ms,
            img.width,
            img.height,
            img.crop_applied,
            decision.foreground_title[:40],
        )
        return {
            "ok": True,
            "source": "local_vlm",
            "app_title": decision.foreground_title,
            "summary": parsed.get("summary", ""),
            "mood_hint": parsed.get("mood_hint", "thinking"),
            "resolution": f"{img.width}x{img.height}",
            "crop_applied": img.crop_applied,
            "elapsed_ms": round(total_ms, 1),
        }

    def handle_proactive_check(self, body: dict[str, Any]) -> dict[str, Any]:
        t0 = time.perf_counter()
        sensitivity = str(body.get("sensitivity") or "balanced").strip()
        force = bool(body.get("force", False))
        crop_mode = body.get("crop_mode")
        extra_kw = body.get("privacy_keywords") if isinstance(body.get("privacy_keywords"), list) else None

        decision = evaluate_privacy(self.settings.privacy, extra_keywords=extra_kw)
        if decision.blocked:
            return {
                "ok": True,
                "blocked": True,
                "should_react": False,
                "reason": decision.reason,
                "app_title": decision.foreground_title,
                "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            }

        img = self.capturer.capture(
            decision,
            detail=False,
            crop_mode_override=str(crop_mode) if crop_mode else None,
            check_diff=True,
        )

        # Skip Ollama completely if the screen has not meaningfully changed (0 GPU waste)
        if not force and img.frame_diff < self.settings.capture.frame_diff_threshold:
            return {
                "ok": True,
                "skipped_static": True,
                "should_react": False,
                "app_title": decision.foreground_title,
                "frame_diff": round(img.frame_diff, 2),
                "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            }

        parsed, vlm_ms = self.vlm.analyze_proactive(img.jpeg_b64, decision.foreground_title, sensitivity)
        total_ms = (time.perf_counter() - t0) * 1000.0
        logger.info(
            "proactive [%dms | cap=%.1fms vlm=%.0fms | %dx%d diff=%.1f] react=%s app=%r",
            int(total_ms),
            img.capture_ms,
            vlm_ms,
            img.width,
            img.height,
            img.frame_diff,
            parsed.get("should_react"),
            decision.foreground_title[:40],
        )
        return {
            "ok": True,
            "should_react": bool(parsed.get("should_react", False)),
            "app_title": decision.foreground_title,
            "summary": parsed.get("summary", ""),
            "mood_hint": parsed.get("mood_hint", "caring"),
            "resolution": f"{img.width}x{img.height}",
            "crop_applied": img.crop_applied,
            "elapsed_ms": round(total_ms, 1),
        }


def make_handler(ctx: VisionServiceContext):
    class VisionHttpHandler(BaseHTTPRequestHandler):
        def _send_json(self, code: int, payload: dict[str, Any]) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self) -> None:
            self._send_json(200, {"ok": True})

        def do_GET(self) -> None:
            if self.path in ("/health", "/v1/vision/status"):
                status = ctx.vlm.check_status()
                status["captureBackend"] = ctx.capturer.backend_name
                status["cropMode"] = ctx.settings.capture.crop_mode
                status["ok"] = True
                self._send_json(200, status)
                return
            self._send_json(404, {"ok": False, "error": "Not found"})

        def do_POST(self) -> None:
            try:
                length = int(self.headers.get("Content-Length", "0"))
                raw_body = self.rfile.read(length) if length > 0 else b"{}"
                body = json.loads(raw_body.decode("utf-8")) if raw_body else {}
                if not isinstance(body, dict):
                    body = {}
            except Exception as exc:
                self._send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
                return

            try:
                if self.path == "/v1/vision/capture":
                    self._send_json(200, ctx.handle_capture(body))
                elif self.path == "/v1/vision/proactive-check":
                    self._send_json(200, ctx.handle_proactive_check(body))
                else:
                    self._send_json(404, {"ok": False, "error": "Not found"})
            except Exception as exc:
                logger.exception("Error handling %s", self.path)
                self._send_json(500, {"ok": False, "error": str(exc)})

        def log_message(self, format: str, *args) -> None:
            return

    return VisionHttpHandler


def main() -> None:
    root = Path(__file__).resolve().parent
    ctx = VisionServiceContext(root)
    host = ctx.settings.server.host
    port = ctx.settings.server.port
    server = ThreadingHTTPServer((host, port), make_handler(ctx))
    logger.info(
        "Local GPU Vision Sidecar listening on http://%s:%d (backend=%s, model=%s, crop=%s)",
        host,
        port,
        ctx.capturer.backend_name,
        ctx.settings.vlm.model,
        ctx.settings.capture.crop_mode,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        logger.info("Shutting down GPU Vision Sidecar...")
    finally:
        server.server_close()
        ctx.close()


if __name__ == "__main__":
    main()
