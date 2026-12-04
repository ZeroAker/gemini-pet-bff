from __future__ import annotations

import json
import time
from typing import Any

import httpx

from vision.config import VlmConfig
from vision.privacy import redact_sensitive_text

CAPTURE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "visible_evidence": {
            "type": "array",
            "items": {"type": "string"},
        },
        "summary": {"type": "string"},
        "mood_hint": {
            "type": "string",
            "enum": ["idle", "happy", "caring", "thinking", "excited", "surprised", "teasing"],
        },
    },
    "required": ["visible_evidence", "summary", "mood_hint"],
}

PROACTIVE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "visible_evidence": {
            "type": "array",
            "items": {"type": "string"},
        },
        "should_react": {"type": "boolean"},
        "summary": {"type": "string"},
        "keywords": {
            "type": "array",
            "items": {"type": "string"},
        },
        "mood_hint": {
            "type": "string",
            "enum": ["idle", "happy", "caring", "thinking", "excited", "surprised", "teasing"],
        },
    },
    "required": ["visible_evidence", "should_react", "summary", "keywords", "mood_hint"],
}

CAPTURE_SYSTEM_PROMPT = (
    "You are a strict, factual desktop vision analyzer for an AI desktop pet. "
    "STEP 1 (visible_evidence): List 1 to 3 concrete things, headings, UI elements, or short literal texts you ACTUALLY see in the screenshot. "
    "STEP 2 (summary): Write a concise Traditional Chinese / Cantonese summary (under 180 chars) STRICTLY grounded in visible_evidence and the image itself. "
    "Do NOT invent details or assume what the user is doing purely from the window title; if the image is unclear or blank, state that objectively. "
    "NEVER transcribe passwords, API keys, bank balances, private chat contents, or personal identifiers. "
    "Return ONLY JSON matching the schema."
)

PROACTIVE_SYSTEM_PROMPT = (
    "You are a strict, factual proactive screen observer for an AI desktop pet. "
    "STEP 1 (visible_evidence): List 1 to 3 concrete objects, UI elements, or short visible texts you ACTUALLY see in the image. "
    "STEP 2 (summary): Describe ONLY objective facts visible in the image in concise Traditional Chinese / Cantonese (under 120 chars), strictly grounded in visible_evidence. "
    "Do NOT hallucinate actions or infer unshown events from the window title alone. "
    "Set should_react=false for boring static browsing, blank screens, unclear crops, or routine idle windows. "
    "Output 2 to 4 concise lowercase keywords representing the core app/topic/task (e.g. ['vscode','typescript','pet-bff'] or ['youtube','gaming']). "
    "NEVER guess or mention how long the user has been viewing the screen (no 'for hours', 'a long time', etc.). "
    "NEVER transcribe passwords, API keys, bank details, or private messages. "
    "Return ONLY JSON matching the schema."
)


class LocalVlmClient:
    """Fast Ollama qwen3-vl client using assistant prefill to suppress thinking tokens."""

    def __init__(self, config: VlmConfig) -> None:
        self.config = config
        self._client = httpx.Client(timeout=config.timeout_sec)

    def close(self) -> None:
        self._client.close()

    def check_status(self) -> dict[str, Any]:
        url = f"{self.config.base_url.rstrip('/')}/api/tags"
        try:
            resp = self._client.get(url, timeout=3.0)
            resp.raise_for_status()
            models = [m.get("name", "") for m in (resp.json().get("models") or []) if isinstance(m, dict)]
            ready = any(m == self.config.model or m.startswith(self.config.model.split(":")[0]) for m in models)
            return {
                "online": True,
                "modelReady": ready,
                "model": self.config.model,
                "ollamaUrl": self.config.base_url,
                "availableModels": models,
            }
        except Exception as exc:
            return {
                "online": False,
                "modelReady": False,
                "model": self.config.model,
                "ollamaUrl": self.config.base_url,
                "error": str(exc),
            }

    def _call_ollama(
        self,
        *,
        system_prompt: str,
        user_text: str,
        img_b64: str,
        schema: dict[str, Any],
        ollama_url_override: str | None = None,
        model_override: str | None = None,
    ) -> tuple[dict[str, Any], float]:
        base_url = (ollama_url_override or self.config.base_url).rstrip("/")
        model_name = (model_override or self.config.model).strip()
        url = f"{base_url}/api/chat"
        sys_text = ("/no_think\n" + system_prompt) if not self.config.think else system_prompt
        messages: list[dict[str, Any]] = [
            {"role": "system", "content": sys_text},
            {"role": "user", "content": user_text, "images": [img_b64]},
        ]
        if not self.config.think:
            messages.append({"role": "assistant", "content": "<think>\n\n</think>\n"})

        payload = {
            "model": model_name,
            "stream": False,
            "think": self.config.think,
            "keep_alive": self.config.keep_alive,
            "format": schema,
            "options": {"temperature": 0.0, "num_predict": max(220, self.config.num_predict)},
            "messages": messages,
        }

        t0 = time.perf_counter()
        resp = self._client.post(url, json=payload)
        resp.raise_for_status()
        elapsed_ms = (time.perf_counter() - t0) * 1000.0

        data = resp.json()
        content = ((data.get("message") or {}).get("content") or "").strip()
        if not content:
            raise RuntimeError("Ollama returned empty content")
        return json.loads(content), elapsed_ms

    def analyze_capture(
        self,
        img_b64: str,
        app_title: str,
        user_prompt: str = "",
        *,
        ollama_url: str | None = None,
        model: str | None = None,
    ) -> tuple[dict[str, Any], float]:
        prompt_line = f"Active window: {app_title or 'Unknown'}."
        if user_prompt.strip():
            prompt_line += f" User question: {user_prompt.strip()[:240]}"
        parsed, ms = self._call_ollama(
            system_prompt=CAPTURE_SYSTEM_PROMPT,
            user_text=prompt_line,
            img_b64=img_b64,
            schema=CAPTURE_SCHEMA,
            ollama_url_override=ollama_url,
            model_override=model,
        )
        parsed["summary"] = redact_sensitive_text(str(parsed.get("summary", "")))
        raw_ev = parsed.get("visible_evidence")
        if isinstance(raw_ev, list):
            parsed["visible_evidence"] = [
                redact_sensitive_text(str(e)).strip()[:80]
                for e in raw_ev
                if isinstance(e, str) and str(e).strip()
            ][:4]
        else:
            parsed["visible_evidence"] = []
        raw_kw = parsed.get("keywords")
        if isinstance(raw_kw, list):
            parsed["keywords"] = [
                redact_sensitive_text(str(k)).strip().lower()[:32]
                for k in raw_kw
                if isinstance(k, str) and str(k).strip()
            ][:5]
        else:
            parsed["keywords"] = []
        return parsed, ms

    def analyze_proactive(
        self,
        img_b64: str,
        app_title: str,
        sensitivity: str = "balanced",
        *,
        ollama_url: str | None = None,
        model: str | None = None,
    ) -> tuple[dict[str, Any], float]:
        user_text = (
            f"Active window: {app_title or 'Unknown'}. "
            f"Sensitivity: {sensitivity} (quiet=only major events/errors, balanced=notable moments, chatty=friendly observations)."
        )
        parsed, ms = self._call_ollama(
            system_prompt=PROACTIVE_SYSTEM_PROMPT,
            user_text=user_text,
            img_b64=img_b64,
            schema=PROACTIVE_SCHEMA,
            ollama_url_override=ollama_url,
            model_override=model,
        )
        parsed["summary"] = redact_sensitive_text(str(parsed.get("summary", "")))
        raw_ev = parsed.get("visible_evidence")
        if isinstance(raw_ev, list):
            parsed["visible_evidence"] = [
                redact_sensitive_text(str(e)).strip()[:80]
                for e in raw_ev
                if isinstance(e, str) and str(e).strip()
            ][:4]
        else:
            parsed["visible_evidence"] = []
        raw_kw = parsed.get("keywords")
        if isinstance(raw_kw, list):
            parsed["keywords"] = [
                redact_sensitive_text(str(k)).strip().lower()[:32]
                for k in raw_kw
                if isinstance(k, str) and str(k).strip()
            ][:5]
        else:
            parsed["keywords"] = []
        return parsed, ms
