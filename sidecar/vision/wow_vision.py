from __future__ import annotations

import base64
import json
import logging
import re
import time
import uuid
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from vision.privacy import redact_sensitive_text

logger = logging.getLogger("vision.wow")

WOW_VERSIONS = ("forever", "retail")

WOW_ROI_SLOTS: dict[str, dict[str, Any]] = {
    "PLAYER": {
        "label": "PLAYER",
        "zh": "操作角色 (自己血條/名)",
        "color_bgr": (120, 230, 80),
        "color_hex": "#50e678",
    },
    "TARGET": {
        "label": "TARGET",
        "zh": "目標 (敵人/Boss/NPC)",
        "color_bgr": (95, 95, 255),
        "color_hex": "#ff5f5f",
    },
    "ZONE": {
        "label": "ZONE",
        "zh": "區域/小地圖標題",
        "color_bgr": (245, 215, 75),
        "color_hex": "#4bd7f5",
    },
    "DPS": {
        "label": "DPS",
        "zh": "輸出/治療統計 (Details)",
        "color_bgr": (70, 175, 255),
        "color_hex": "#ffaf46",
    },
    "PARTY": {
        "label": "PARTY",
        "zh": "隊伍/團隊框架",
        "color_bgr": (235, 130, 200),
        "color_hex": "#c882eb",
    },
    "ALERT": {
        "label": "ALERT",
        "zh": "拾取/警報/對話區",
        "color_bgr": (70, 235, 245),
        "color_hex": "#f5eb46",
    },
}

WOW_SCENE_MODES = [
    "combat",
    "dungeon_raid",
    "city_idle",
    "open_world_travel",
    "auction_house",
    "dead_ghost",
    "loot_roll",
    "menu_bag",
    "loading_or_charselect",
    "other",
]

WOW_SCENE_MODE_LABELS: dict[str, str] = {
    "combat": "戰鬥中",
    "dungeon_raid": "副本／團本",
    "city_idle": "主城掛機／整備",
    "open_world_travel": "野外探索／趕路",
    "auction_house": "拍賣場",
    "dead_ghost": "陣亡／靈魂跑屍",
    "loot_roll": "拾取／需求貪婪",
    "menu_bag": "介面／背包天賦",
    "loading_or_charselect": "載入／選角畫面",
    "other": "其他",
}

WOW_PLAYER_STATUSES = [
    "normal",
    "low_hp",
    "casting",
    "dead_ghost",
    "drinking_eating",
    "mounted",
    "afk_idle",
    "unknown",
]

WOW_TARGET_KINDS = [
    "boss",
    "elite",
    "rare",
    "mob",
    "friendly_npc",
    "player",
    "none",
]

WOW_GROUP_MODES = ["solo", "party_5", "raid", "unknown"]

WOW_MOOD_HINTS = ["idle", "happy", "caring", "thinking", "excited", "surprised", "teasing"]


def detect_wow_version(process_name: str, exe_path: str = "", window_title: str = "") -> str | None:
    proc = (process_name or "").strip().lower()
    path_low = (exe_path or "").strip().lower().replace("/", "\\")
    title_low = (window_title or "").strip().lower()
    if proc not in ("wow.exe", "wowclassic.exe", "wowb.exe", "wowt.exe"):
        return None
    if proc == "wowclassic.exe" or "_forever_" in path_low or "_classic" in path_low or "classic" in title_low:
        return "forever"
    return "retail"


def _clamp_roi_box(raw: Any) -> list[int] | None:
    if isinstance(raw, dict):
        vals = [raw.get("x1"), raw.get("y1"), raw.get("x2"), raw.get("y2")]
    elif isinstance(raw, (list, tuple)) and len(raw) == 4:
        vals = list(raw)
    else:
        return None
    try:
        x1, y1, x2, y2 = [int(round(float(v))) for v in vals]
    except (TypeError, ValueError):
        return None
    x1 = max(0, min(999, x1))
    y1 = max(0, min(999, y1))
    x2 = max(1, min(1000, x2))
    y2 = max(1, min(1000, y2))
    if x2 < x1:
        x1, x2 = x2, x1
    if y2 < y1:
        y1, y2 = y2, y1
    if (x2 - x1) < 8 or (y2 - y1) < 8:
        return None
    return [x1, y1, x2, y2]


def get_default_wow_profile() -> dict[str, Any]:
    return {
        "enabled": True,
        "use_hud_strip": True,
        "use_few_shot": True,
        "max_few_shot": 2,
        "characters": [],
        "rois": {
            "forever": {},
            "retail": {},
        },
    }


def sanitize_wow_profile(raw: Any) -> dict[str, Any]:
    base = get_default_wow_profile()
    if not isinstance(raw, dict):
        return base

    enabled = bool(raw.get("enabled", True))
    use_hud_strip = bool(raw.get("use_hud_strip", True))
    use_few_shot = bool(raw.get("use_few_shot", True))
    try:
        max_few_shot = max(0, min(3, int(raw.get("max_few_shot", 2))))
    except (TypeError, ValueError):
        max_few_shot = 2

    characters: list[dict[str, str]] = []
    seen_chars: set[tuple[str, str]] = set()
    raw_chars = raw.get("characters")
    if isinstance(raw_chars, list):
        for item in raw_chars[:30]:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or "").strip()[:40]
            if not name:
                continue
            char_class = str(item.get("class") or item.get("char_class") or "").strip()[:24]
            role = str(item.get("role") or "").strip()[:16]
            version = str(item.get("version") or "all").strip().lower()
            if version not in ("forever", "retail", "all"):
                version = "all"
            key = (name.lower(), version)
            if key in seen_chars:
                continue
            seen_chars.add(key)
            characters.append(
                {
                    "name": name,
                    "class": char_class,
                    "role": role,
                    "version": version,
                }
            )

    rois: dict[str, dict[str, list[int]]] = {"forever": {}, "retail": {}}
    raw_rois = raw.get("rois")
    if isinstance(raw_rois, dict):
        for ver in WOW_VERSIONS:
            ver_map = raw_rois.get(ver)
            if not isinstance(ver_map, dict):
                continue
            cleaned_ver: dict[str, list[int]] = {}
            for slot_key in WOW_ROI_SLOTS:
                box = _clamp_roi_box(ver_map.get(slot_key))
                if box is not None:
                    cleaned_ver[slot_key] = box
            rois[ver] = cleaned_ver

    return {
        "enabled": enabled,
        "use_hud_strip": use_hud_strip,
        "use_few_shot": use_few_shot,
        "max_few_shot": max_few_shot,
        "characters": characters,
        "rois": rois,
    }


def sanitize_wow_structured_state(raw: Any) -> dict[str, Any]:
    src = raw if isinstance(raw, dict) else {}
    scene_mode = str(src.get("scene_mode") or "other").strip().lower()
    if scene_mode not in WOW_SCENE_MODES:
        scene_mode = "other"

    zone_name = redact_sensitive_text(str(src.get("zone_name") or "")).strip()[:60]
    if zone_name.lower() in ("null", "none", "unknown", "n/a", "無"):
        zone_name = ""

    ps = src.get("player_self") if isinstance(src.get("player_self"), dict) else {}
    ps_name = redact_sensitive_text(str(ps.get("name") or "")).strip()[:40]
    if ps_name.lower() in ("null", "none", "unknown", "n/a", "無"):
        ps_name = ""

    def _safe_pct(val: Any) -> int:
        try:
            n = int(round(float(val)))
            if 0 <= n <= 100:
                return n
        except (TypeError, ValueError):
            pass
        return -1

    ps_hp = _safe_pct(ps.get("hp_pct"))
    ps_res = _safe_pct(ps.get("resource_pct"))
    ps_status = str(ps.get("status") or "unknown").strip().lower()
    if ps_status not in WOW_PLAYER_STATUSES:
        ps_status = "unknown"

    te = src.get("target_entity") if isinstance(src.get("target_entity"), dict) else {}
    te_name = redact_sensitive_text(str(te.get("name") or "")).strip()[:50]
    if te_name.lower() in ("null", "none", "unknown", "n/a", "無"):
        te_name = ""
    te_kind = str(te.get("kind") or ("none" if not te_name else "mob")).strip().lower()
    if te_kind not in WOW_TARGET_KINDS:
        te_kind = "none" if not te_name else "mob"
    if not te_name:
        te_kind = "none"
    te_hp = _safe_pct(te.get("hp_pct")) if te_name else -1

    group_mode = str(src.get("group_mode") or "unknown").strip().lower()
    if group_mode not in WOW_GROUP_MODES:
        group_mode = "unknown"

    party_count = -1
    try:
        pc_raw = src.get("party_count")
        if pc_raw is not None:
            pc_int = int(round(float(pc_raw)))
            if 0 <= pc_int <= 40:
                party_count = pc_int
    except (TypeError, ValueError):
        party_count = -1

    highlight_event = redact_sensitive_text(str(src.get("highlight_event") or "")).strip()[:120]
    summary = redact_sensitive_text(str(src.get("summary") or "")).strip()[:220]
    mood_hint = str(src.get("mood_hint") or "thinking").strip().lower()
    if mood_hint not in WOW_MOOD_HINTS:
        mood_hint = "thinking"

    raw_kw = src.get("keywords")
    keywords: list[str] = []
    if isinstance(raw_kw, list):
        for k in raw_kw[:6]:
            if isinstance(k, str) and k.strip():
                clean_k = redact_sensitive_text(k).strip().lower()[:32]
                if clean_k and clean_k not in keywords:
                    keywords.append(clean_k)

    result: dict[str, Any] = {
        "scene_mode": scene_mode,
        "zone_name": zone_name,
        "player_self": {
            "name": ps_name,
            "hp_pct": ps_hp,
            "resource_pct": ps_res,
            "status": ps_status,
        },
        "target_entity": {
            "name": te_name,
            "kind": te_kind,
            "hp_pct": te_hp,
        },
        "group_mode": group_mode,
        "party_count": party_count,
        "highlight_event": highlight_event,
        "summary": summary,
        "mood_hint": mood_hint,
        "keywords": keywords,
    }
    if "should_react" in src:
        result["should_react"] = bool(src.get("should_react"))
    return result


def _rect_iou(a: tuple[int, int, int, int], b: tuple[int, int, int, int]) -> float:
    ax1, ay1, aw, ah = a
    bx1, by1, bw, bh = b
    ax2, ay2 = ax1 + aw, ay1 + ah
    bx2, by2 = bx1 + bw, by1 + bh
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    inter = max(0, ix2 - ix1) * max(0, iy2 - iy1)
    if inter <= 0:
        return 0.0
    union = aw * ah + bw * bh - inter
    return inter / max(1, union)


def _extract_uniform_grid_blocks(
    mask: np.ndarray,
    crop_w: int,
    crop_h: int,
    *,
    allow_partial_width: bool = True,
) -> tuple[list[tuple[int, int, int, int]], float]:
    """Find the largest cluster of uniform-sized rectangular UI blocks inside a binary mask."""
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    min_w = max(16, int(crop_w * 0.035))
    min_h = max(10, int(crop_h * 0.025))
    candidates: list[tuple[int, int, int, int]] = []
    for cnt in contours:
        x, y, w, h = cv2.boundingRect(cnt)
        if w < min_w or h < min_h:
            continue
        if w > crop_w * 0.94 and h > crop_h * 0.94:
            continue
        aspect = w / max(1.0, float(h))
        if aspect < 0.35 or aspect > 14.0:
            continue
        fill = cv2.contourArea(cnt) / max(1.0, float(w * h))
        if fill < 0.48:
            continue
        candidates.append((int(x), int(y), int(w), int(h)))

    if not candidates:
        return [], 0.0

    # Cluster candidates by consistent block height (and width, allowing partially depleted HP bars)
    best_cluster: list[tuple[int, int, int, int]] = []
    best_score = -1.0

    for ref in candidates:
        _, _, rw, rh = ref
        cluster: list[tuple[int, int, int, int]] = []
        for cand in candidates:
            _, _, cw, ch = cand
            if not (rh * 0.72 <= ch <= rh * 1.28):
                continue
            min_cw = rw * 0.28 if allow_partial_width else rw * 0.72
            if not (min_cw <= cw <= rw * 1.32):
                continue
            cluster.append(cand)

        # Deduplicate overlapping boxes
        cluster.sort(key=lambda r: (r[2] * r[3]), reverse=True)
        dedup: list[tuple[int, int, int, int]] = []
        for c in cluster:
            if all(_rect_iou(c, kept) < 0.35 for kept in dedup):
                dedup.append(c)

        if not dedup:
            continue

        # Score favors larger clusters with grid-aligned columns/rows (filters out random 3D world shapes)
        n = len(dedup)
        xs = [r[0] for r in dedup]
        ys = [r[1] for r in dedup]
        aligned_pairs = 0
        for i in range(n):
            for j in range(i + 1, n):
                if abs(xs[i] - xs[j]) <= max(5, int(rw * 0.08)) or abs(ys[i] - ys[j]) <= max(5, int(rh * 0.12)):
                    aligned_pairs += 1
        align_ratio = (aligned_pairs / max(1, n * (n - 1) / 2)) if n >= 2 else 0.0
        score = float(n) * (1.0 + 0.8 * align_ratio)
        if score > best_score:
            best_score = score
            best_cluster = dedup

    # Sort neatly top-to-bottom in row bands, then left-to-right
    if best_cluster:
        med_h = float(np.median([r[3] for r in best_cluster]))
        row_tol = max(8.0, med_h * 0.55)
        best_cluster.sort(key=lambda r: (int(r[1] // row_tol), r[0]))
        best_cluster = best_cluster[:40]
    return best_cluster, best_score


def detect_wow_party_blocks(
    raw_bgr: np.ndarray,
    party_box: list[int] | None,
) -> dict[str, Any]:
    """Count colored unit-frame blocks in the 4K [PARTY] ROI using OpenCV (~2ms)."""
    if raw_bgr is None or not party_box or len(party_box) != 4:
        return {"count": -1, "group_mode": "unknown", "blocks": [], "confidence": "none"}

    raw_h, raw_w = raw_bgr.shape[:2]
    rx1 = max(0, min(raw_w - 2, int(round(party_box[0] * raw_w / 1000.0))))
    ry1 = max(0, min(raw_h - 2, int(round(party_box[1] * raw_h / 1000.0))))
    rx2 = max(rx1 + 2, min(raw_w, int(round(party_box[2] * raw_w / 1000.0))))
    ry2 = max(ry1 + 2, min(raw_h, int(round(party_box[3] * raw_h / 1000.0))))
    crop = raw_bgr[ry1:ry2, rx1:rx2]
    ch, cw = crop.shape[:2]
    if cw < 24 or ch < 16:
        return {"count": -1, "group_mode": "unknown", "blocks": [], "confidence": "none"}

    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    h_ch, s_ch, v_ch = cv2.split(hsv)
    del h_ch

    # Mask A: Class-colored or bright white health bars separated by dark borders
    color_mask = (((s_ch >= 40) & (v_ch >= 48)) | ((s_ch < 40) & (v_ch >= 155))).astype(np.uint8) * 255
    # Carve out dark separator lines cleanly
    dark_sep = (v_ch <= 34)
    color_mask[dark_sep] = 0
    kernel_open = np.ones((3, 3), dtype=np.uint8)
    color_mask = cv2.morphologyEx(color_mask, cv2.MORPH_OPEN, kernel_open, iterations=1)

    # Mask B: Any non-black rectangular frame cell separated by 1-3px dark border (catches dead/dark bars too)
    cell_mask = (gray >= 38).astype(np.uint8) * 255
    cell_mask = cv2.morphologyEx(cell_mask, cv2.MORPH_OPEN, kernel_open, iterations=1)

    blocks_a, score_a = _extract_uniform_grid_blocks(color_mask, cw, ch, allow_partial_width=True)
    blocks_b, score_b = _extract_uniform_grid_blocks(cell_mask, cw, ch, allow_partial_width=False)

    # Prefer Mask A (class-colored bars) unless Mask B found a clearly larger uniform grid (e.g. raid with dead/dark bars)
    if len(blocks_b) > len(blocks_a) and score_b > score_a * 1.12 and len(blocks_b) >= 2:
        chosen = blocks_b
    else:
        chosen = blocks_a

    count = len(chosen)
    if count <= 0:
        return {"count": 0, "group_mode": "solo", "blocks": [], "confidence": "low"}
    if count == 1:
        return {"count": 1, "group_mode": "solo", "blocks": chosen, "confidence": "medium"}
    if count <= 5:
        return {"count": count, "group_mode": "party_5", "blocks": chosen, "confidence": "high"}
    return {"count": count, "group_mode": "raid", "blocks": chosen, "confidence": "high"}


def build_wow_composite_image(
    raw_bgr: np.ndarray,
    rois: dict[str, list[int]],
    *,
    overview_max_width: int = 1600,
    overview_max_height: int = 900,
    jpeg_quality: int = 90,
    use_hud_strip: bool = True,
    party_info: dict[str, Any] | None = None,
) -> tuple[str, int, int, list[str]]:
    """Build a single composite JPEG: top 4K-cropped zoomed HUD strip + bottom ROI-annotated overview."""
    raw_h, raw_w = raw_bgr.shape[:2]
    active_slots = [k for k in WOW_ROI_SLOTS if k in rois and rois[k]]

    # 1. Build resized overview with crisp colored ROI boxes & labels
    scale = min(1.0, overview_max_width / max(1, raw_w), overview_max_height / max(1, raw_h))
    ov_w = max(320, int(round(raw_w * scale)))
    ov_h = max(180, int(round(raw_h * scale)))
    overview = cv2.resize(raw_bgr, (ov_w, ov_h), interpolation=cv2.INTER_AREA) if scale < 0.999 else raw_bgr.copy()

    for slot in active_slots:
        x1n, y1n, x2n, y2n = rois[slot]
        ox1 = max(0, min(ov_w - 1, int(round(x1n * ov_w / 1000.0))))
        oy1 = max(0, min(ov_h - 1, int(round(y1n * ov_h / 1000.0))))
        ox2 = max(ox1 + 2, min(ov_w - 1, int(round(x2n * ov_w / 1000.0))))
        oy2 = max(oy1 + 2, min(ov_h - 1, int(round(y2n * ov_h / 1000.0))))
        color = WOW_ROI_SLOTS[slot]["color_bgr"]
        cv2.rectangle(overview, (ox1, oy1), (ox2, oy2), color, 2)
        tag = f"[{slot}]"
        (tw, th), _ = cv2.getTextSize(tag, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 2)
        ly = max(th + 6, oy1)
        cv2.rectangle(overview, (ox1, ly - th - 6), (min(ov_w - 1, ox1 + tw + 8), ly), color, -1)
        cv2.putText(overview, tag, (ox1 + 4, ly - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (12, 14, 20), 2, cv2.LINE_AA)

    final_img = overview

    # 2. Build 4K native-resolution zoomed HUD strip at the top so tiny text is ultra sharp
    if use_hud_strip and active_slots:
        cols = min(3, len(active_slots))
        gap = 6
        header_h = 22
        cell_inner_h = 132
        cell_w = max(160, (ov_w - gap * (cols + 1)) // cols)
        rows = (len(active_slots) + cols - 1) // cols
        strip_h = rows * (header_h + cell_inner_h) + gap * (rows + 1) + 4
        strip = np.full((strip_h, ov_w, 3), (16, 18, 28), dtype=np.uint8)

        for idx, slot in enumerate(active_slots):
            r = idx // cols
            c = idx % cols
            cx = gap + c * (cell_w + gap)
            cy = gap + r * (header_h + cell_inner_h + gap)
            color = WOW_ROI_SLOTS[slot]["color_bgr"]

            x1n, y1n, x2n, y2n = rois[slot]
            rx1 = max(0, min(raw_w - 2, int(round(x1n * raw_w / 1000.0))))
            ry1 = max(0, min(raw_h - 2, int(round(y1n * raw_h / 1000.0))))
            rx2 = max(rx1 + 2, min(raw_w, int(round(x2n * raw_w / 1000.0))))
            ry2 = max(ry1 + 2, min(raw_h, int(round(y2n * raw_h / 1000.0))))
            crop = raw_bgr[ry1:ry2, rx1:rx2].copy()

            header_label = f"[{slot}] 4K ZOOM"
            if slot == "PARTY" and party_info and int(party_info.get("count", -1)) >= 0:
                p_cnt = int(party_info["count"])
                p_mode = str(party_info.get("group_mode") or "").upper()
                header_label = f"[PARTY] CV COUNT: {p_cnt}P ({p_mode})"
                for b_idx, (bx, by, bw, bh) in enumerate(party_info.get("blocks") or [], start=1):
                    cv2.rectangle(crop, (bx, by), (bx + bw, by + bh), (80, 255, 160), 2)
                    cv2.putText(
                        crop,
                        str(b_idx),
                        (bx + 3, min(crop.shape[0] - 2, by + max(12, bh // 2 + 4))),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.45,
                        (255, 255, 255),
                        2,
                        cv2.LINE_AA,
                    )

            # Header bar
            cv2.rectangle(strip, (cx, cy), (cx + cell_w, cy + header_h), color, -1)
            cv2.putText(
                strip,
                header_label,
                (cx + 8, cy + header_h - 6),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.52,
                (12, 14, 20),
                2,
                cv2.LINE_AA,
            )

            # Crop container background
            body_y = cy + header_h
            cv2.rectangle(strip, (cx, body_y), (cx + cell_w, body_y + cell_inner_h), (26, 30, 44), -1)

            ch, cw = crop.shape[:2]
            if cw > 0 and ch > 0:
                fit = min(cell_w / cw, cell_inner_h / ch, 2.4)
                nw = max(4, min(cell_w, int(round(cw * fit))))
                nh = max(4, min(cell_inner_h, int(round(ch * fit))))
                interp = cv2.INTER_CUBIC if fit > 1.0 else cv2.INTER_AREA
                resized_crop = cv2.resize(crop, (nw, nh), interpolation=interp)
                # Subtle unsharp mask for crisp Chinese characters on HUD text crops
                if slot != "PARTY":
                    blur_c = cv2.GaussianBlur(resized_crop, (0, 0), 0.9)
                    resized_crop = cv2.addWeighted(resized_crop, 1.35, blur_c, -0.35, 0)
                px = cx + (cell_w - nw) // 2
                py = body_y + (cell_inner_h - nh) // 2
                strip[py : py + nh, px : px + nw] = resized_crop

            cv2.rectangle(strip, (cx, cy), (cx + cell_w, body_y + cell_inner_h), color, 2)

        # Thin separator bar between strip and overview
        sep = np.full((4, ov_w, 3), (70, 82, 110), dtype=np.uint8)
        final_img = np.vstack([strip, sep, overview])

    ok, buf = cv2.imencode(".jpg", final_img, [int(cv2.IMWRITE_JPEG_QUALITY), max(86, jpeg_quality)])
    if not ok:
        raise RuntimeError("Failed to encode WoW composite image")
    b64 = base64.b64encode(buf.tobytes()).decode("ascii")
    return b64, int(final_img.shape[1]), int(final_img.shape[0]), active_slots


def reconcile_wow_output(
    raw_parsed: dict[str, Any],
    wow_version: str,
    profile: dict[str, Any],
    *,
    party_info: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], list[str], str, list[str]]:
    """Apply character roster grounding, CV party count anchoring, anti-confusion guard, and evidence synthesis."""
    state = sanitize_wow_structured_state(raw_parsed)
    roster = [
        c
        for c in (profile.get("characters") or [])
        if isinstance(c, dict) and c.get("version") in ("all", wow_version)
    ]

    # Anchor party_count & group_mode when OpenCV confidently counted color blocks in [PARTY]
    if party_info and int(party_info.get("count", -1)) >= 0:
        cv_count = int(party_info["count"])
        cv_mode = str(party_info.get("group_mode") or "unknown")
        cv_conf = str(party_info.get("confidence") or "none")
        state["party_count"] = cv_count
        if cv_conf == "high" and cv_mode in ("party_5", "raid"):
            state["group_mode"] = cv_mode
        elif cv_count == 0 and state["group_mode"] == "unknown":
            state["group_mode"] = "solo"

    ps = state["player_self"]
    te = state["target_entity"]

    # Match player name against user's known character roster
    matched_char: dict[str, str] | None = None
    ps_name_low = ps["name"].lower()
    if ps_name_low:
        for ch in roster:
            cname = str(ch.get("name") or "").strip()
            if cname and (cname.lower() == ps_name_low or cname.lower() in ps_name_low or ps_name_low in cname.lower()):
                matched_char = ch
                ps["name"] = cname
                break

    # Anti-confusion guard: never allow a hostile target/boss name to overwrite player_self.name
    if (
        ps["name"]
        and te["name"]
        and ps["name"].lower() == te["name"].lower()
        and te["kind"] in ("boss", "elite", "rare", "mob")
        and matched_char is None
    ):
        ps["name"] = ""

    # If roster has only 1 character for this version and player name wasn't readable, annotate softly
    if not ps["name"] and len(roster) == 1 and state["scene_mode"] != "loading_or_charselect":
        matched_char = roster[0]
        ps["name"] = str(roster[0].get("name") or "")

    # Build high-signal structured visible_evidence for downstream Gemini reaction
    evidence: list[str] = []
    scene_zh = WOW_SCENE_MODE_LABELS.get(state["scene_mode"], state["scene_mode"])
    zone_part = f"（{state['zone_name']}）" if state["zone_name"] else ""
    group_map = {"solo": "單人", "party_5": "5人隊伍", "raid": "團隊"}
    p_cnt = int(state.get("party_count", -1))
    if state["group_mode"] in group_map:
        cnt_suffix = f"({p_cnt}人)" if p_cnt >= 2 else ""
        group_part = f" · {group_map[state['group_mode']]}{cnt_suffix}"
    elif p_cnt >= 2:
        group_part = f" · 隊伍/團隊({p_cnt}人)"
    else:
        group_part = ""
    evidence.append(f"場景：{scene_zh}{zone_part}{group_part}")

    player_bits: list[str] = []
    if ps["name"]:
        if matched_char and matched_char.get("class"):
            role_txt = f"/{matched_char['role']}" if matched_char.get("role") else ""
            player_bits.append(f"{ps['name']}({matched_char['class']}{role_txt})")
        else:
            player_bits.append(ps["name"])
    if ps["hp_pct"] >= 0:
        player_bits.append(f"血量{ps['hp_pct']}%")
    if ps["resource_pct"] >= 0:
        player_bits.append(f"資源{ps['resource_pct']}%")
    status_zh = {
        "low_hp": "殘血警告",
        "casting": "施法中",
        "dead_ghost": "靈魂／已陣亡",
        "drinking_eating": "飲水回復",
        "mounted": "騎乘中",
        "afk_idle": "掛機待命",
    }.get(ps["status"], "")
    if status_zh:
        player_bits.append(status_zh)
    if player_bits:
        evidence.append("操作角色(主人)：" + " ".join(player_bits))

    if te["name"] and te["kind"] != "none":
        kind_zh = {
            "boss": "Boss",
            "elite": "精英",
            "rare": "稀有",
            "mob": "小怪",
            "friendly_npc": "友善NPC",
            "player": "其他玩家",
        }.get(te["kind"], "")
        hp_str = f" 血量{te['hp_pct']}%" if te["hp_pct"] >= 0 else ""
        label_k = f"({kind_zh})" if kind_zh else ""
        evidence.append(f"目標{label_k}：{te['name']}{hp_str}")

    if state["highlight_event"]:
        evidence.append(f"重點：{state['highlight_event']}")

    summary = state["summary"]
    if not summary:
        summary = "；".join(evidence)[:180]
    state["summary"] = summary

    # Build clean keywords
    kw_list: list[str] = ["wow", f"wow-{wow_version}"]
    if state["zone_name"]:
        kw_list.append(state["zone_name"].lower()[:32])
    if te["name"] and te["kind"] in ("boss", "elite", "rare"):
        kw_list.append(te["name"].lower()[:32])
    for k in state.get("keywords", []):
        if k not in kw_list:
            kw_list.append(k)
    kw_list = kw_list[:5]
    state["keywords"] = kw_list

    return state, evidence[:4], summary, kw_list


class WowProfileStore:
    """Manages local wow_vision_profile.json in Documents\\GeminiPetWorkspace with mtime hot-reload."""

    def __init__(self, workspace_dir: Path) -> None:
        self.workspace_dir = workspace_dir
        self.profile_path = workspace_dir / "wow_vision_profile.json"
        self._mtime: float = -1.0
        self._cache: dict[str, Any] = get_default_wow_profile()
        self.load(force=True)

    def load(self, force: bool = False) -> dict[str, Any]:
        try:
            if not self.profile_path.exists():
                self.workspace_dir.mkdir(parents=True, exist_ok=True)
                default_data = get_default_wow_profile()
                self.profile_path.write_text(
                    json.dumps(default_data, ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8",
                )
                self._cache = default_data
                self._mtime = self.profile_path.stat().st_mtime
                return dict(self._cache)

            mtime = self.profile_path.stat().st_mtime
            if not force and mtime == self._mtime:
                return dict(self._cache)

            parsed = json.loads(self.profile_path.read_text(encoding="utf-8"))
            self._cache = sanitize_wow_profile(parsed)
            self._mtime = mtime
            return dict(self._cache)
        except Exception as exc:
            logger.warning("Failed to load WoW profile %s: %s", self.profile_path, exc)
            return dict(self._cache)

    def save(self, raw_data: Any) -> dict[str, Any]:
        cleaned = sanitize_wow_profile(raw_data)
        self.workspace_dir.mkdir(parents=True, exist_ok=True)
        self.profile_path.write_text(
            json.dumps(cleaned, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        self._cache = cleaned
        try:
            self._mtime = self.profile_path.stat().st_mtime
        except OSError:
            self._mtime = time.time()
        return dict(cleaned)


class WowGoldenSampleStore:
    """Manages corrected WoW golden examples (few-shot injection + LoRA JSONL export) locally."""

    def __init__(self, workspace_dir: Path) -> None:
        self.samples_dir = workspace_dir / "wow_golden_samples"
        self.index_path = self.samples_dir / "samples.json"
        self.dataset_path = self.samples_dir / "wow_dataset.jsonl"
        self._samples: list[dict[str, Any]] = []
        self._load_index()

    def _load_index(self) -> None:
        if not self.index_path.exists():
            self._samples = []
            return
        try:
            raw = json.loads(self.index_path.read_text(encoding="utf-8"))
            self._samples = [s for s in raw if isinstance(s, dict) and s.get("id")] if isinstance(raw, list) else []
        except Exception as exc:
            logger.warning("Failed to read WoW golden samples index: %s", exc)
            self._samples = []

    def _persist(self) -> None:
        self.samples_dir.mkdir(parents=True, exist_ok=True)
        self.index_path.write_text(
            json.dumps(self._samples, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        self._export_lora_jsonl()

    def _export_lora_jsonl(self) -> None:
        lines: list[str] = []
        for s in self._samples:
            img_file = str(s.get("image_file") or "")
            img_path = self.samples_dir / img_file
            if not img_file or not img_path.exists():
                continue
            ver = str(s.get("wow_version") or "forever")
            gt = sanitize_wow_structured_state(s.get("ground_truth"))
            record = {
                "id": s["id"],
                "wow_version": ver,
                "images": [str(img_path)],
                "messages": [
                    {
                        "role": "user",
                        "content": f"<image>\nAnalyze this World of Warcraft ({ver}) frame using the [PLAYER], [TARGET], [ZONE], [DPS] labels and output strict JSON.",
                    },
                    {
                        "role": "assistant",
                        "content": json.dumps(gt, ensure_ascii=False),
                    },
                ],
            }
            lines.append(json.dumps(record, ensure_ascii=False))
        self.dataset_path.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")

    def list_samples(self) -> list[dict[str, Any]]:
        self._load_index()
        return list(reversed(self._samples))

    def get_sample_image_bytes(self, sample_id: str) -> bytes | None:
        safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", sample_id or "")
        if not safe_id:
            return None
        for s in self._samples:
            if s.get("id") == safe_id:
                p = self.samples_dir / str(s.get("image_file") or "")
                if p.exists():
                    return p.read_bytes()
        return None

    def save_sample(
        self,
        *,
        jpeg_bytes: bytes,
        wow_version: str,
        ground_truth: dict[str, Any],
        pinned: bool = True,
        note: str = "",
        sample_id: str | None = None,
    ) -> dict[str, Any]:
        self._load_index()
        ver = "retail" if wow_version == "retail" else "forever"
        gt = sanitize_wow_structured_state(ground_truth)
        self.samples_dir.mkdir(parents=True, exist_ok=True)

        # Compress image cleanly for fast few-shot injection (max 1024px wide)
        arr = np.frombuffer(jpeg_bytes, dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError("Invalid JPEG bytes for golden sample")
        h, w = img.shape[:2]
        if w > 1024:
            nh = max(64, int(round(h * (1024.0 / w))))
            img = cv2.resize(img, (1024, nh), interpolation=cv2.INTER_AREA)
        ok, enc = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
        if not ok:
            raise ValueError("Failed to encode golden sample JPEG")

        sid = re.sub(r"[^a-zA-Z0-9_-]", "", sample_id or "") or f"wow_{ver}_{int(time.time())}_{uuid.uuid4().hex[:6]}"
        img_name = f"{sid}.jpg"
        (self.samples_dir / img_name).write_bytes(enc.tobytes())

        entry = {
            "id": sid,
            "ts": time.strftime("%Y-%m-%d %H:%M:%S"),
            "wow_version": ver,
            "pinned": bool(pinned),
            "note": str(note or "").strip()[:120],
            "image_file": img_name,
            "ground_truth": gt,
        }

        replaced = False
        for idx, existing in enumerate(self._samples):
            if existing.get("id") == sid:
                self._samples[idx] = entry
                replaced = True
                break
        if not replaced:
            self._samples.append(entry)
        self._persist()
        return entry

    def toggle_pin(self, sample_id: str, pinned: bool) -> dict[str, Any] | None:
        self._load_index()
        for s in self._samples:
            if s.get("id") == sample_id:
                s["pinned"] = bool(pinned)
                self._persist()
                return s
        return None

    def delete_sample(self, sample_id: str) -> bool:
        self._load_index()
        target = None
        remaining: list[dict[str, Any]] = []
        for s in self._samples:
            if s.get("id") == sample_id:
                target = s
            else:
                remaining.append(s)
        if target is None:
            return False
        img_path = self.samples_dir / str(target.get("image_file") or "")
        try:
            if img_path.exists():
                img_path.unlink()
        except OSError:
            pass
        self._samples = remaining
        self._persist()
        return True

    def select_few_shot(self, wow_version: str, max_count: int = 2) -> list[dict[str, Any]]:
        if max_count <= 0:
            return []
        self._load_index()
        same_ver = [s for s in self._samples if s.get("wow_version") == wow_version]
        pool = same_ver if same_ver else list(self._samples)
        if not pool:
            return []

        pinned = [s for s in reversed(pool) if s.get("pinned")]
        unpinned = [s for s in reversed(pool) if not s.get("pinned")]
        ordered = (pinned + unpinned)[:max_count]

        results: list[dict[str, Any]] = []
        for s in ordered:
            img_path = self.samples_dir / str(s.get("image_file") or "")
            if not img_path.exists():
                continue
            try:
                b64 = base64.b64encode(img_path.read_bytes()).decode("ascii")
                results.append(
                    {
                        "id": s["id"],
                        "wow_version": s.get("wow_version", wow_version),
                        "image_b64": b64,
                        "ground_truth": sanitize_wow_structured_state(s.get("ground_truth")),
                    }
                )
            except OSError:
                continue
        return results
