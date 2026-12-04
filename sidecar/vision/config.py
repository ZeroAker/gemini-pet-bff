from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import yaml


@dataclass
class ServerConfig:
    host: str = "127.0.0.1"
    port: int = 8766


@dataclass
class CaptureConfig:
    backend: str = "auto"
    monitor_index: int = 0
    crop_mode: str = "active_window"  # active_window | full_monitor
    proactive_max_width: int = 1280
    proactive_max_height: int = 720
    detail_max_width: int = 1600
    detail_max_height: int = 900
    jpeg_quality: int = 82
    frame_diff_threshold: float = 1.8


@dataclass
class PrivacyConfig:
    block_if_any_visible: bool = True
    mask_private_windows: bool = True
    block_keywords: list[str] = field(default_factory=list)
    block_processes: list[str] = field(default_factory=list)
    mask_keywords: list[str] = field(default_factory=list)


@dataclass
class VlmConfig:
    base_url: str = "http://127.0.0.1:11434"
    model: str = "qwen3-vl:8b"
    think: bool = False
    keep_alive: str = "30m"
    timeout_sec: float = 12.0
    num_predict: int = 160


@dataclass
class AppHintRule:
    match_process: list[str] = field(default_factory=list)
    match_title: list[str] = field(default_factory=list)
    display_name: str = ""
    tags: list[str] = field(default_factory=list)
    focus_prompt: str = ""


@dataclass
class VisionSettings:
    server: ServerConfig = field(default_factory=ServerConfig)
    capture: CaptureConfig = field(default_factory=CaptureConfig)
    privacy: PrivacyConfig = field(default_factory=PrivacyConfig)
    vlm: VlmConfig = field(default_factory=VlmConfig)
    app_hints: list[AppHintRule] = field(default_factory=list)


def match_app_hint(
    hints: list[AppHintRule],
    process_name: str,
    window_title: str,
) -> AppHintRule | None:
    proc_low = (process_name or "").strip().lower()
    title_low = (window_title or "").strip().lower()
    for rule in hints:
        proc_ok = not rule.match_process or any(
            p.strip().lower() == proc_low for p in rule.match_process if p.strip()
        )
        title_ok = not rule.match_title or any(
            t.strip().lower() in title_low for t in rule.match_title if t.strip()
        )
        if (rule.match_process or rule.match_title) and proc_ok and title_ok:
            return rule
    return None


def load_vision_settings(sidecar_root: Path) -> VisionSettings:
    path = sidecar_root / "config" / "vision_settings.yaml"
    raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    hints_raw = raw.get("app_hints") or []
    app_hints = [
        AppHintRule(
            match_process=list(item.get("match_process") or []),
            match_title=list(item.get("match_title") or []),
            display_name=str(item.get("display_name") or "").strip(),
            tags=[str(t).strip().lower() for t in (item.get("tags") or []) if str(t).strip()],
            focus_prompt=str(item.get("focus_prompt") or "").strip(),
        )
        for item in hints_raw
        if isinstance(item, dict)
    ]
    return VisionSettings(
        server=ServerConfig(**(raw.get("server") or {})),
        capture=CaptureConfig(**(raw.get("capture") or {})),
        privacy=PrivacyConfig(**(raw.get("privacy") or {})),
        vlm=VlmConfig(**(raw.get("vlm") or {})),
        app_hints=app_hints,
    )
