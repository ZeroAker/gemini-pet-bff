from __future__ import annotations

import argparse
import ctypes
import json
import logging
import os
import sys
import threading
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

        parsed, vlm_ms = self.vlm.analyze_capture(
            img.jpeg_b64,
            decision.foreground_title,
            user_prompt,
            ollama_url=str(body.get("ollama_url") or "") or None,
            model=str(body.get("model") or "") or None,
        )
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

        parsed, vlm_ms = self.vlm.analyze_proactive(
            img.jpeg_b64,
            decision.foreground_title,
            sensitivity,
            ollama_url=str(body.get("ollama_url") or "") or None,
            model=str(body.get("model") or "") or None,
        )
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
            "keywords": parsed.get("keywords", []),
            "mood_hint": parsed.get("mood_hint", "caring"),
            "resolution": f"{img.width}x{img.height}",
            "crop_applied": img.crop_applied,
            "elapsed_ms": round(total_ms, 1),
        }


def _is_pid_alive(pid: int) -> bool:
    if pid <= 0:
        return True
    if sys.platform == "win32":
        SYNCHRONIZE = 0x00100000
        handle = ctypes.windll.kernel32.OpenProcess(SYNCHRONIZE, False, pid)
        if not handle:
            return False
        try:
            WAIT_TIMEOUT = 0x00000102
            res = ctypes.windll.kernel32.WaitForSingleObject(handle, 0)
            return res == WAIT_TIMEOUT
        finally:
            ctypes.windll.kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def _start_parent_watchdog(parent_pid: int, server: ThreadingHTTPServer) -> None:
    if parent_pid <= 0:
        return

    def _watch() -> None:
        while True:
            time.sleep(2.0)
            if not _is_pid_alive(parent_pid):
                logger.info("Parent process (pid=%d) exited; shutting down sidecar...", parent_pid)
                server.shutdown()
                return

    threading.Thread(target=_watch, name="parent-watchdog", daemon=True).start()


def make_handler(ctx: VisionServiceContext, server_ref: list[ThreadingHTTPServer]):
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
            if self.path == "/v1/vision/shutdown":
                self._send_json(200, {"ok": True, "shutting_down": True})
                if server_ref:
                    threading.Thread(target=server_ref[0].shutdown, daemon=True).start()
                return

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
    parser = argparse.ArgumentParser(description="Local GPU Screen Vision Sidecar")
    parser.add_argument("--parent-pid", type=int, default=0, help="Auto-exit when this parent PID terminates")
    parser.add_argument("--port", type=int, default=0, help="Override HTTP port")
    args = parser.parse_args()

    root = Path(__file__).resolve().parent
    ctx = VisionServiceContext(root)
    host = ctx.settings.server.host
    port = args.port or ctx.settings.server.port
    server_ref: list[ThreadingHTTPServer] = []
    server = ThreadingHTTPServer((host, port), make_handler(ctx, server_ref))
    server_ref.append(server)
    _start_parent_watchdog(args.parent_pid, server)

    logger.info(
        "Local GPU Vision Sidecar listening on http://%s:%d (backend=%s, model=%s, crop=%s, parent_pid=%d)",
        host,
        port,
        ctx.capturer.backend_name,
        ctx.settings.vlm.model,
        ctx.settings.capture.crop_mode,
        args.parent_pid,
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
