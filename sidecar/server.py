from __future__ import annotations

import argparse
import base64
import ctypes
import json
import logging
import os
import sys
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from vision.capture import GpuScreenCapturer
from vision.config import (
    AppHintRule,
    VisionSettings,
    ensure_and_load_app_hints_json,
    load_vision_settings,
    match_app_hint,
    parse_app_hints_list,
)
from vision.privacy import evaluate_privacy
from vision.vlm_client import LocalVlmClient, get_default_vlm_prompts_dict, normalize_vlm_prompts

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("vision.server")


class VisionServiceContext:
    def __init__(
        self,
        root: Path,
        app_hints_file: Path | None = None,
        vlm_prompts_file: Path | None = None,
    ) -> None:
        self.root = root
        self._settings_path = root / "config" / "vision_settings.yaml"
        self._settings_mtime: float = self._get_settings_mtime()
        self.settings: VisionSettings = load_vision_settings(root)
        self._external_hints_path: Path | None = app_hints_file
        self._external_hints_mtime: float = 0.0
        self._external_hints: list[AppHintRule] | None = None
        if self._external_hints_path is not None:
            self._load_external_hints_if_needed(force=True)
        self._external_vlm_prompts_path: Path | None = vlm_prompts_file
        self._external_vlm_prompts_mtime: float = 0.0
        self._external_vlm_prompts: dict[str, Any] | None = None
        if self._external_vlm_prompts_path is not None:
            self._load_external_vlm_prompts_if_needed(force=True)
        self.capturer = GpuScreenCapturer(self.settings.capture)
        self.vlm = LocalVlmClient(self.settings.vlm)
        self._logs_lock = threading.Lock()
        self._logs: deque[dict[str, Any]] = deque(maxlen=40)
        self._latest_frame_jpeg: bytes | None = None

    def _get_settings_mtime(self) -> float:
        try:
            return self._settings_path.stat().st_mtime
        except OSError:
            return 0.0

    def _load_external_hints_if_needed(self, force: bool = False) -> None:
        path = self._external_hints_path
        if path is None:
            return
        try:
            exists = path.exists()
            mtime = path.stat().st_mtime if exists else -1.0
            if not force and exists and mtime == self._external_hints_mtime:
                return
            self._external_hints = ensure_and_load_app_hints_json(path, self.settings.app_hints)
            self._external_hints_mtime = path.stat().st_mtime
            logger.info("Loaded local app_hints file %s (%d rules)", path, len(self._external_hints))
        except Exception as exc:
            logger.warning("Failed to load local app_hints file %s (keeping previous): %s", path, exc)

    def _load_external_vlm_prompts_if_needed(self, force: bool = False) -> None:
        path = self._external_vlm_prompts_path
        if path is None:
            return
        try:
            exists = path.exists()
            mtime = path.stat().st_mtime if exists else -1.0
            if not force and exists and mtime == self._external_vlm_prompts_mtime:
                return
            if not exists:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(
                    json.dumps(get_default_vlm_prompts_dict(), ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8",
                )
            raw = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                raise ValueError("vlm_prompts JSON must be an object")
            self._external_vlm_prompts = normalize_vlm_prompts(raw)
            self._external_vlm_prompts_mtime = path.stat().st_mtime
            logger.info("Loaded local vlm_prompts file %s", path)
        except Exception as exc:
            logger.warning("Failed to load local vlm_prompts file %s (keeping previous): %s", path, exc)

    def get_default_hints(self) -> list[AppHintRule]:
        if self._external_hints is not None:
            return self._external_hints
        return self.settings.app_hints

    def get_active_vlm_prompts(self, body_override: Any) -> dict[str, Any] | None:
        if isinstance(body_override, dict):
            return normalize_vlm_prompts(body_override)
        return self._external_vlm_prompts

    def reload_settings_if_changed(self) -> None:
        mtime = self._get_settings_mtime()
        if mtime > self._settings_mtime:
            try:
                self.settings = load_vision_settings(self.root)
                self.capturer.config = self.settings.capture
                self.vlm.config = self.settings.vlm
                self._settings_mtime = mtime
                logger.info("Hot-reloaded vision_settings.yaml (%d app_hints)", len(self.settings.app_hints))
            except Exception as exc:
                logger.warning("Failed to hot-reload vision_settings.yaml: %s", exc)
        self._load_external_hints_if_needed()
        self._load_external_vlm_prompts_if_needed()

    def set_latest_frame_b64(self, jpeg_b64: str) -> None:
        try:
            raw = base64.b64decode(jpeg_b64)
            with self._logs_lock:
                self._latest_frame_jpeg = raw
        except Exception:
            pass

    def get_latest_frame_jpeg(self) -> bytes | None:
        with self._logs_lock:
            return self._latest_frame_jpeg

    def clear_logs(self) -> None:
        with self._logs_lock:
            self._logs.clear()
            self._latest_frame_jpeg = None

    def record_log(self, entry: dict[str, Any]) -> None:
        with self._logs_lock:
            self._logs.appendleft(
                {
                    "ts": time.strftime("%H:%M:%S"),
                    "ts_ms": int(time.time() * 1000),
                    **entry,
                }
            )

    def get_logs(self) -> list[dict[str, Any]]:
        with self._logs_lock:
            return list(self._logs)

    def close(self) -> None:
        self.capturer.close()
        self.vlm.close()

    @staticmethod
    def _parse_override_hints(raw_hints: Any, fallback: list[AppHintRule]) -> list[AppHintRule]:
        if not isinstance(raw_hints, list):
            return fallback
        return parse_app_hints_list(raw_hints)

    def handle_capture(self, body: dict[str, Any]) -> dict[str, Any]:
        self.reload_settings_if_changed()
        t0 = time.perf_counter()
        mode = str(body.get("mode") or "local_vlm").strip()
        user_prompt = str(body.get("userPrompt") or body.get("user_prompt") or "")
        detail = bool(body.get("detail", True))
        crop_mode = body.get("crop_mode")
        max_w = body.get("max_width")
        max_h = body.get("max_height")
        extra_kw = body.get("privacy_keywords") if isinstance(body.get("privacy_keywords"), list) else None
        active_hints = self._parse_override_hints(body.get("app_hints"), self.get_default_hints())

        decision = evaluate_privacy(self.settings.privacy, extra_keywords=extra_kw)
        if decision.blocked:
            res = {
                "ok": False,
                "blocked": True,
                "reason": decision.reason,
                "app_title": decision.foreground_title,
                "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            }
            self.record_log({"kind": "capture", "status": "blocked", "app_title": decision.foreground_title, "reason": decision.reason, "elapsed_ms": res["elapsed_ms"]})
            return res

        img = self.capturer.capture(
            decision,
            detail=detail,
            max_width_override=int(max_w) if isinstance(max_w, (int, float)) and max_w > 0 else None,
            max_height_override=int(max_h) if isinstance(max_h, (int, float)) and max_h > 0 else None,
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

        app_hint = match_app_hint(
            active_hints,
            decision.foreground_process,
            decision.foreground_title,
            decision.foreground_exe_path,
        )
        effective_identity = (
            f"{app_hint.display_name} ({decision.foreground_process})"
            if app_hint and app_hint.display_name and decision.foreground_process
            else (app_hint.display_name if app_hint and app_hint.display_name else decision.foreground_app_identity)
        )

        self.set_latest_frame_b64(img.jpeg_b64)
        parsed, vlm_ms = self.vlm.analyze_capture(
            img.jpeg_b64,
            decision.foreground_title,
            user_prompt,
            app_identity=effective_identity,
            process_name=decision.foreground_process,
            focus_prompt=app_hint.focus_prompt if app_hint else "",
            extra_tags=app_hint.tags if app_hint else None,
            vlm_prompts=self.get_active_vlm_prompts(body.get("vlm_prompts")),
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
            effective_identity[:40],
        )
        result = {
            "ok": True,
            "source": "local_vlm",
            "app_title": decision.foreground_title,
            "app_identity": effective_identity,
            "process_name": decision.foreground_process,
            "visible_evidence": parsed.get("visible_evidence", []),
            "summary": parsed.get("summary", ""),
            "mood_hint": parsed.get("mood_hint", "thinking"),
            "resolution": f"{img.width}x{img.height}",
            "crop_applied": img.crop_applied,
            "elapsed_ms": round(total_ms, 1),
        }
        self.record_log(
            {
                "kind": "capture",
                "status": "ok",
                "app_title": effective_identity or decision.foreground_title,
                "exe_path": decision.foreground_exe_path,
                "hint_matched": app_hint.display_name if app_hint else "",
                "visible_evidence": parsed.get("visible_evidence", []),
                "summary": result["summary"],
                "mood_hint": result["mood_hint"],
                "keywords": parsed.get("keywords", []),
                "resolution": result["resolution"],
                "crop_applied": img.crop_applied,
                "elapsed_ms": result["elapsed_ms"],
            }
        )
        return result

    def handle_proactive_check(self, body: dict[str, Any]) -> dict[str, Any]:
        self.reload_settings_if_changed()
        t0 = time.perf_counter()
        sensitivity = str(body.get("sensitivity") or "balanced").strip()
        force = bool(body.get("force", False))
        crop_mode = body.get("crop_mode")
        max_w = body.get("max_width")
        max_h = body.get("max_height")
        extra_kw = body.get("privacy_keywords") if isinstance(body.get("privacy_keywords"), list) else None
        active_hints = self._parse_override_hints(body.get("app_hints"), self.get_default_hints())

        decision = evaluate_privacy(self.settings.privacy, extra_keywords=extra_kw)
        if decision.blocked:
            res = {
                "ok": True,
                "blocked": True,
                "should_react": False,
                "reason": decision.reason,
                "app_title": decision.foreground_title,
                "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            }
            self.record_log({"kind": "proactive", "status": "blocked", "app_title": decision.foreground_title, "reason": decision.reason, "elapsed_ms": res["elapsed_ms"]})
            return res

        img = self.capturer.capture(
            decision,
            detail=False,
            max_width_override=int(max_w) if isinstance(max_w, (int, float)) and max_w > 0 else None,
            max_height_override=int(max_h) if isinstance(max_h, (int, float)) and max_h > 0 else None,
            crop_mode_override=str(crop_mode) if crop_mode else None,
            check_diff=True,
        )

        # Skip Ollama completely if the screen has not meaningfully changed (0 GPU waste)
        if not force and img.frame_diff < self.settings.capture.frame_diff_threshold:
            res = {
                "ok": True,
                "skipped_static": True,
                "should_react": False,
                "app_title": decision.foreground_title,
                "frame_diff": round(img.frame_diff, 2),
                "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            }
            self.record_log({"kind": "proactive", "status": "skipped_static", "app_title": decision.foreground_title, "frame_diff": res["frame_diff"], "elapsed_ms": res["elapsed_ms"]})
            return res

        app_hint = match_app_hint(
            active_hints,
            decision.foreground_process,
            decision.foreground_title,
            decision.foreground_exe_path,
        )
        effective_identity = (
            f"{app_hint.display_name} ({decision.foreground_process})"
            if app_hint and app_hint.display_name and decision.foreground_process
            else (app_hint.display_name if app_hint and app_hint.display_name else decision.foreground_app_identity)
        )

        self.set_latest_frame_b64(img.jpeg_b64)
        parsed, vlm_ms = self.vlm.analyze_proactive(
            img.jpeg_b64,
            decision.foreground_title,
            sensitivity,
            app_identity=effective_identity,
            process_name=decision.foreground_process,
            focus_prompt=app_hint.focus_prompt if app_hint else "",
            extra_tags=app_hint.tags if app_hint else None,
            vlm_prompts=self.get_active_vlm_prompts(body.get("vlm_prompts")),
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
            effective_identity[:40],
        )
        result = {
            "ok": True,
            "should_react": bool(parsed.get("should_react", False)),
            "app_title": decision.foreground_title,
            "app_identity": effective_identity,
            "process_name": decision.foreground_process,
            "visible_evidence": parsed.get("visible_evidence", []),
            "summary": parsed.get("summary", ""),
            "keywords": parsed.get("keywords", []),
            "mood_hint": parsed.get("mood_hint", "caring"),
            "resolution": f"{img.width}x{img.height}",
            "crop_applied": img.crop_applied,
            "elapsed_ms": round(total_ms, 1),
        }
        self.record_log(
            {
                "kind": "proactive",
                "status": "react" if result["should_react"] else "quiet",
                "sensitivity": sensitivity,
                "app_title": effective_identity or decision.foreground_title,
                "exe_path": decision.foreground_exe_path,
                "hint_matched": app_hint.display_name if app_hint else "",
                "visible_evidence": parsed.get("visible_evidence", []),
                "summary": result["summary"],
                "keywords": result["keywords"],
                "mood_hint": result["mood_hint"],
                "resolution": result["resolution"],
                "crop_applied": img.crop_applied,
                "frame_diff": round(img.frame_diff, 2),
                "elapsed_ms": result["elapsed_ms"],
            }
        )
        return result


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


DEBUG_HTML = """<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Local GPU Vision Debug</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f121d; color: #e8eeff; padding: 18px; }
    .top { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid rgba(255,255,255,0.1); }
    .title { font-size: 18px; font-weight: 700; }
    .meta { font-size: 12px; color: #9aa7c7; font-family: ui-monospace, Consolas, monospace; }
    .actions { display: flex; gap: 8px; align-items: center; }
    button { background: rgba(116,185,255,0.16); color: #dfeaff; border: 1px solid rgba(116,185,255,0.35); border-radius: 8px; padding: 6px 12px; cursor: pointer; font-size: 12px; }
    button:hover { background: rgba(116,185,255,0.28); }
    .list { display: flex; flex-direction: column; gap: 10px; max-width: 980px; }
    .card { background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.09); border-radius: 12px; padding: 12px 14px; }
    .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; font-size: 12px; }
    .badge { padding: 2px 8px; border-radius: 999px; font-weight: 700; font-size: 11px; }
    .b-react, .b-ok { background: rgba(46,204,113,0.2); color: #55efc4; }
    .b-quiet { background: rgba(116,185,255,0.18); color: #74b9ff; }
    .b-skipped_static { background: rgba(255,255,255,0.08); color: #9aa7c7; }
    .b-blocked { background: rgba(231,76,60,0.22); color: #ff7675; }
    .app { color: #b8c7e8; font-weight: 600; }
    .summary { font-size: 14px; line-height: 1.5; color: #f4f7ff; margin: 4px 0 8px; }
    .kws { display: flex; gap: 6px; flex-wrap: wrap; }
    .kw { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: rgba(162,155,254,0.18); color: #c7c2ff; font-family: ui-monospace, Consolas, monospace; }
    .ev { font-size: 12px; color: #9ee6c2; background: rgba(46,204,113,0.08); border-left: 2px solid #2ecc71; padding: 4px 8px; margin: 4px 0 6px; border-radius: 4px; }
    .preview-box { margin-bottom: 14px; display: none; }
    .preview-box img { max-width: 560px; width: 100%; border-radius: 10px; border: 1px solid rgba(255,255,255,0.14); }
    .empty { color: #8c98b8; padding: 24px 0; }
  </style>
</head>
<body>
  <div class="top">
    <div>
      <div class="title">👁️ Local GPU Vision — 即時觀察日誌（Visual Grounding · 零落碟）</div>
      <div class="meta" id="statusLine">載入狀態中...</div>
    </div>
    <div class="actions">
      <label class="meta"><input type="checkbox" id="previewChk" /> 顯示最新一幀（純 RAM）</label>
      <label class="meta"><input type="checkbox" id="autoChk" checked /> 每 2 秒自動刷新</label>
      <button id="refreshBtn">立即刷新</button>
      <button id="clearBtn">清空紀錄</button>
    </div>
  </div>
  <div class="preview-box" id="previewBox"><img id="previewImg" alt="Latest RAM frame" /></div>
  <div class="list" id="logList"><div class="empty">尚無觀察紀錄，等桌寵主動掃描一次或點擊「測試主動視覺」就會出現。</div></div>
  <script>
    const statusLine = document.getElementById('statusLine');
    const logList = document.getElementById('logList');
    const autoChk = document.getElementById('autoChk');
    const previewChk = document.getElementById('previewChk');
    const previewBox = document.getElementById('previewBox');
    const previewImg = document.getElementById('previewImg');
    function esc(s) { return String(s || '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }
    previewChk.onchange = () => {
      previewBox.style.display = previewChk.checked ? 'block' : 'none';
      if (previewChk.checked) previewImg.src = '/v1/vision/latest-frame?t=' + Date.now();
    };
    async function load() {
      try {
        const [stRes, lgRes] = await Promise.all([fetch('/v1/vision/status'), fetch('/v1/vision/logs')]);
        const st = await stRes.json();
        const lg = await lgRes.json();
        statusLine.textContent = `Model: ${st.model} | Backend: ${st.captureBackend} | Crop: ${st.cropMode} | Ollama: ${st.online ? 'ONLINE' : 'OFFLINE'}`;
        if (previewChk.checked) previewImg.src = '/v1/vision/latest-frame?t=' + Date.now();
        const items = lg.logs || [];
        if (!items.length) {
          logList.innerHTML = '<div class="empty">尚無觀察紀錄，等桌寵主動掃描一次或點擊「測試主動視覺」就會出現。</div>';
          return;
        }
        logList.innerHTML = items.map(it => {
          const kws = (it.keywords || []).map(k => `<span class="kw">#${esc(k)}</span>`).join('');
          const evs = (it.visible_evidence || []).length ? `<div class="ev">🔎 畫面證據：${(it.visible_evidence || []).map(esc).join(' ｜ ')}</div>` : '';
          const body = it.summary ? `<div class="summary">${esc(it.summary)}</div>` : (it.reason ? `<div class="summary">🛡️ 已略過：${esc(it.reason)}</div>` : `<div class="summary">畫面靜止未變化（diff=${esc(it.frame_diff)}），跳過 VLM。</div>`);
          return `<div class="card">
            <div class="row">
              <span class="meta">${esc(it.ts)}</span>
              <span class="badge b-${esc(it.status)}">${esc((it.kind || '').toUpperCase())} · ${esc((it.status || '').toUpperCase())}</span>
              ${it.hint_matched ? `<span class="badge b-quiet">🏷️ ${esc(it.hint_matched)}</span>` : ''}
              ${it.sensitivity ? `<span class="meta">mode: ${esc(it.sensitivity)}</span>` : ''}
              ${it.resolution ? `<span class="meta">${esc(it.resolution)}</span>` : ''}
              ${it.elapsed_ms ? `<span class="meta">${esc(it.elapsed_ms)} ms</span>` : ''}
              ${it.mood_hint ? `<span class="meta">mood: ${esc(it.mood_hint)}</span>` : ''}
            </div>
            <div class="app">${esc(it.app_title || '(無視窗標題)')}</div>
            ${it.exe_path ? `<div class="meta" style="margin:2px 0 6px;word-break:break-all;">📁 ${esc(it.exe_path)}</div>` : ''}
            ${evs}
            ${body}
            ${kws ? `<div class="kws">${kws}</div>` : ''}
          </div>`;
        }).join('');
      } catch (e) {
        statusLine.textContent = '無法連線至 Sidecar：' + e.message;
      }
    }
    document.getElementById('refreshBtn').onclick = load;
    document.getElementById('clearBtn').onclick = async () => { await fetch('/v1/vision/logs/clear', { method: 'POST' }); load(); };
    load();
    setInterval(() => { if (autoChk.checked) load(); }, 2000);
  </script>
</body>
</html>
"""


def make_handler(ctx: VisionServiceContext, server_ref: list[ThreadingHTTPServer]):
    class VisionHttpHandler(BaseHTTPRequestHandler):
        def _send_html(self, code: int, html: str) -> None:
            raw = html.encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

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
            path_only = self.path.split("?", 1)[0]
            if path_only in ("/debug", "/"):
                self._send_html(200, DEBUG_HTML)
                return
            if path_only == "/v1/vision/latest-frame":
                raw = ctx.get_latest_frame_jpeg()
                if not raw:
                    self._send_json(404, {"ok": False, "error": "No frame in RAM yet"})
                    return
                self.send_response(200)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(raw)
                return
            if path_only == "/v1/vision/logs":
                self._send_json(200, {"ok": True, "logs": ctx.get_logs()})
                return
            if path_only in ("/health", "/v1/vision/status"):
                status = ctx.vlm.check_status()
                status["captureBackend"] = ctx.capturer.backend_name
                status["cropMode"] = ctx.settings.capture.crop_mode
                status["ok"] = True
                self._send_json(200, status)
                return
            self._send_json(404, {"ok": False, "error": "Not found"})

        def do_POST(self) -> None:
            if self.path == "/v1/vision/logs/clear":
                ctx.clear_logs()
                self._send_json(200, {"ok": True})
                return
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
    parser.add_argument(
        "--app-hints-file",
        type=str,
        default="",
        help="Optional path to local JSON file storing app_hints rules (auto-created if missing)",
    )
    parser.add_argument(
        "--vlm-prompts-file",
        type=str,
        default="",
        help="Optional path to local JSON file storing VLM base prompts (auto-created if missing)",
    )
    args = parser.parse_args()

    hints_path_raw = (args.app_hints_file or os.environ.get("VISION_APP_HINTS_FILE") or "").strip()
    app_hints_file = Path(hints_path_raw).expanduser() if hints_path_raw else None
    vlm_prompts_raw = (args.vlm_prompts_file or os.environ.get("VISION_VLM_PROMPTS_FILE") or "").strip()
    vlm_prompts_file = Path(vlm_prompts_raw).expanduser() if vlm_prompts_raw else None

    root = Path(__file__).resolve().parent
    ctx = VisionServiceContext(root, app_hints_file=app_hints_file, vlm_prompts_file=vlm_prompts_file)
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
