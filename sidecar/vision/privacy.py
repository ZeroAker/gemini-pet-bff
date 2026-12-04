from __future__ import annotations

import ctypes
import ctypes.wintypes as wintypes
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

from vision.config import PrivacyConfig


def _enable_windows_dpi_awareness() -> None:
    """Ensure GetWindowRect returns physical 4K pixels matching DXGI (bettercam)."""
    if sys.platform != "win32":
        return
    try:
        # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
        ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


_enable_windows_dpi_awareness()


@dataclass
class WindowInfo:
    hwnd: int
    title: str
    process_name: str
    rect: tuple[int, int, int, int]  # left, top, right, bottom
    is_foreground: bool = False


@dataclass
class PrivacyDecision:
    blocked: bool
    reason: str = ""
    foreground_title: str = ""
    foreground_rect: tuple[int, int, int, int] | None = None
    mask_rects: list[tuple[int, int, int, int]] = field(default_factory=list)


# Regex patterns for secondary text redaction before returning summaries
_SENSITIVE_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(?:sk|pk|rk|ghp|gho|glpat|AIza)[A-Za-z0-9_\-]{12,}\b"), "[REDACTED_KEY]"),
    (re.compile(r"\b(?:\d[ -]*?){13,19}\b"), "[REDACTED_CARD]"),
    (re.compile(r"(?i)(password|passwd|pwd|otp|驗證碼|密碼)\s*[:=：]\s*\S+"), r"\1: [REDACTED]"),
    (re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"), "[REDACTED_EMAIL]"),
]


def redact_sensitive_text(text: str) -> str:
    if not text:
        return ""
    cleaned = text
    for pattern, repl in _SENSITIVE_PATTERNS:
        cleaned = pattern.sub(repl, cleaned)
    return cleaned.strip()


def _get_process_name(pid: int) -> str:
    if sys.platform != "win32" or pid <= 0:
        return ""
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    kernel32 = ctypes.windll.kernel32
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return ""
    try:
        size = wintypes.DWORD(260)
        buf = ctypes.create_unicode_buffer(260)
        if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return Path(buf.value).name.lower()
        return ""
    finally:
        kernel32.CloseHandle(handle)


def enumerate_visible_windows() -> list[WindowInfo]:
    """Enumerate all visible, non-minimized top-level windows on Windows."""
    if sys.platform != "win32":
        return []

    user32 = ctypes.windll.user32
    fg_hwnd = user32.GetForegroundWindow()
    results: list[WindowInfo] = []

    EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def callback(hwnd: int, _lparam: int) -> bool:
        if not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value.strip()
        if not title:
            return True

        rect = wintypes.RECT()
        if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
            return True
        if (rect.right - rect.left) < 40 or (rect.bottom - rect.top) < 40:
            return True

        pid = wintypes.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        proc = _get_process_name(pid.value)

        results.append(
            WindowInfo(
                hwnd=int(hwnd),
                title=title,
                process_name=proc,
                rect=(int(rect.left), int(rect.top), int(rect.right), int(rect.bottom)),
                is_foreground=(int(hwnd) == int(fg_hwnd)),
            )
        )
        return True

    user32.EnumWindows(EnumWindowsProc(callback), 0)
    return results


def _matches_any(text: str, keywords: list[str]) -> str | None:
    low = text.lower()
    for kw in keywords:
        k = kw.strip().lower()
        if k and k in low:
            return kw
    return None


def evaluate_privacy(
    config: PrivacyConfig,
    extra_keywords: list[str] | None = None,
) -> PrivacyDecision:
    """Evaluate all visible windows BEFORE grabbing any screen frame."""
    windows = enumerate_visible_windows()
    block_keywords = list(config.block_keywords) + [k for k in (extra_keywords or []) if k]
    block_procs = {p.strip().lower() for p in config.block_processes if p.strip()}

    fg_win: WindowInfo | None = next((w for w in windows if w.is_foreground), None)
    fg_title = fg_win.title if fg_win else ""
    fg_rect = fg_win.rect if fg_win else None

    # 1. Check foreground window first (always enforced)
    if fg_win:
        if fg_win.process_name in block_procs:
            return PrivacyDecision(
                blocked=True,
                reason=f"privacy_process:{fg_win.process_name}",
                foreground_title=fg_title,
                foreground_rect=fg_rect,
            )
        hit = _matches_any(fg_win.title, block_keywords)
        if hit:
            return PrivacyDecision(
                blocked=True,
                reason=f"privacy_keyword:{hit}",
                foreground_title=fg_title,
                foreground_rect=fg_rect,
            )

    # 2. Check ALL visible windows on screen (catches side-by-side banking / password apps)
    mask_rects: list[tuple[int, int, int, int]] = []
    for win in windows:
        if config.block_if_any_visible:
            if win.process_name in block_procs:
                return PrivacyDecision(
                    blocked=True,
                    reason=f"visible_privacy_process:{win.process_name}",
                    foreground_title=fg_title,
                    foreground_rect=fg_rect,
                )
            hit = _matches_any(win.title, block_keywords)
            if hit:
                return PrivacyDecision(
                    blocked=True,
                    reason=f"visible_privacy_keyword:{hit}",
                    foreground_title=fg_title,
                    foreground_rect=fg_rect,
                )

        if config.mask_private_windows and not win.is_foreground:
            if _matches_any(win.title, config.mask_keywords):
                mask_rects.append(win.rect)

    return PrivacyDecision(
        blocked=False,
        foreground_title=fg_title,
        foreground_rect=fg_rect,
        mask_rects=mask_rects,
    )
