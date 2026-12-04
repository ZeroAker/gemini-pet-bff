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
class VisionSettings:
    server: ServerConfig = field(default_factory=ServerConfig)
    capture: CaptureConfig = field(default_factory=CaptureConfig)
    privacy: PrivacyConfig = field(default_factory=PrivacyConfig)
    vlm: VlmConfig = field(default_factory=VlmConfig)


def load_vision_settings(sidecar_root: Path) -> VisionSettings:
    path = sidecar_root / "config" / "vision_settings.yaml"
    raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return VisionSettings(
        server=ServerConfig(**(raw.get("server") or {})),
        capture=CaptureConfig(**(raw.get("capture") or {})),
        privacy=PrivacyConfig(**(raw.get("privacy") or {})),
        vlm=VlmConfig(**(raw.get("vlm") or {})),
    )
