/* [DESKTOP-ADAPTER-ONLY] Do not modify during standard Web Self-Upgrade */
// Live2D 角色播放器初始化、嘴型同步、姿勢動態、自動眨眼與情緒表情切換。
// 依賴順序：desktop-adapter.js 之後；執行期呼叫 da.syncLive2dOutfitParams。
(function () {
  var da = window.__petDaInternal;
  var LIVE2D_MOOD_EXPRESSION_MAP = {
    idle: null,
    happy: 'smile',
    thinking: 'thinking',
    sleepy: 'sleepy',
    sleepy_rub_eye: 'rub_eye',
    caring: 'shy',
    crashed: 'gloom'
  };
  var live2dRunning = false;
  var live2dLipSyncTimer = null;
  var live2dLipSyncUntil = 0;
  var live2dPoseTimer = null;
  var live2dPoseStartedAt = 0;
  var live2dBlinkTimeout = null;
  var live2dBlinkTimer = null;

  function stopLive2dLipSync() {
    if (live2dLipSyncTimer) {
      clearInterval(live2dLipSyncTimer);
      live2dLipSyncTimer = null;
    }
    live2dLipSyncUntil = 0;
    if (da.state.live2dActive && da.state.live2dPlayer && typeof da.state.live2dPlayer.lipSync === 'function') {
      try { da.state.live2dPlayer.lipSync(0); } catch (e) {}
    }
  }

  function triggerLive2dSpeak(text) {
    if (!da.state.live2dActive || !da.state.live2dPlayer) return;
    if (typeof da.state.live2dPlayer.lipSync !== 'function') return;
    var len = typeof text === 'string' ? text.trim().length : 0;
    var durationMs = Math.min(5500, Math.max(1200, len * 85));
    live2dLipSyncUntil = Date.now() + durationMs;
    if (live2dLipSyncTimer) return;
    live2dLipSyncTimer = setInterval(function () {
      if (!da.state.live2dActive || !da.state.live2dPlayer || Date.now() >= live2dLipSyncUntil) {
        stopLive2dLipSync();
        return;
      }
      var t = Date.now() / 85;
      var wave = 0.25 + 0.65 * Math.abs(Math.sin(t) * Math.cos(t * 0.41));
      try { da.state.live2dPlayer.lipSync(wave); } catch (e) {}
    }, 65);
  }

  function stopLive2dPoseMotion(resetParams) {
    if (live2dPoseTimer) {
      clearInterval(live2dPoseTimer);
      live2dPoseTimer = null;
    }
    if (resetParams && da.state.live2dActive && da.state.live2dPlayer && typeof da.state.live2dPlayer.setParameter === 'function') {
      try {
        da.state.live2dPlayer.setParameter('ParamRubOffset', 0);
        da.state.live2dPlayer.setParameter('ParamAngleZ', 0);
        da.state.live2dPlayer.setParameter('ParamAngleY', 0);
      } catch (e) {}
    }
  }

  function startLive2dPoseMotion(poseKey) {
    stopLive2dPoseMotion(false);
    da.state.live2dPoseKey = poseKey || 'idle';
    live2dPoseStartedAt = Date.now();
    if (!da.state.live2dActive || !da.state.live2dPlayer || typeof da.state.live2dPlayer.setParameter !== 'function') return;

    if (poseKey !== 'thinking' && poseKey !== 'sleepy' && poseKey !== 'sleepy_rub_eye') {
      try {
        da.state.live2dPlayer.setParameter('ParamRubOffset', 0);
        da.state.live2dPlayer.setParameter('ParamAngleZ', 0);
      } catch (e) {}
      return;
    }

    var tick = function () {
      if (!da.state.live2dActive || !da.state.live2dPlayer) {
        stopLive2dPoseMotion(false);
        return;
      }
      var t = (Date.now() - live2dPoseStartedAt) / 1000;
      try {
        if (da.state.live2dPoseKey === 'sleepy_rub_eye') {
          da.state.live2dPlayer.setParameter('ParamRubOffset', Math.sin(t * 9.5));
          da.state.live2dPlayer.setParameter('ParamAngleZ', -5 + Math.sin(t * 4.5) * 2.5);
          da.state.live2dPlayer.setParameter('ParamAngleY', -4 + Math.cos(t * 3.5) * 2);
        } else if (da.state.live2dPoseKey === 'sleepy') {
          da.state.live2dPlayer.setParameter('ParamRubOffset', 0);
          da.state.live2dPlayer.setParameter('ParamAngleZ', Math.sin(t * 0.45) * 5.5);
          da.state.live2dPlayer.setParameter('ParamAngleY', -10 + Math.sin(t * 0.75) * 4.5);
          da.state.live2dPlayer.setParameter('ParamBreath', 0.5 + 0.5 * Math.sin(t * 0.95));
        } else if (da.state.live2dPoseKey === 'thinking') {
          da.state.live2dPlayer.setParameter('ParamRubOffset', 0);
          da.state.live2dPlayer.setParameter('ParamAngleZ', -8 + Math.sin(t * 0.9) * 3.2);
          da.state.live2dPlayer.setParameter('ParamAngleY', 4 + Math.cos(t * 0.7) * 2);
        }
      } catch (e) {}
    };
    tick();
    live2dPoseTimer = setInterval(tick, 33);
  }

  function stopLive2dAutoBlink(resetOpen) {
    if (live2dBlinkTimeout) {
      clearTimeout(live2dBlinkTimeout);
      live2dBlinkTimeout = null;
    }
    if (live2dBlinkTimer) {
      clearInterval(live2dBlinkTimer);
      live2dBlinkTimer = null;
    }
    if (resetOpen && da.state.live2dActive && da.state.live2dPlayer && typeof da.state.live2dPlayer.setParameter === 'function') {
      try {
        da.state.live2dPlayer.setParameter('ParamEyeLOpen', 1);
        da.state.live2dPlayer.setParameter('ParamEyeROpen', 1);
      } catch (e) {}
    }
  }

  function scheduleNextLive2dBlink(delayMs) {
    if (!da.state.live2dActive || !da.state.live2dPlayer) return;
    if (da.state.live2dPoseKey === 'sleepy' || da.state.live2dPoseKey === 'sleepy_rub_eye') return;
    if (live2dBlinkTimeout) clearTimeout(live2dBlinkTimeout);
    var wait = typeof delayMs === 'number' ? delayMs : (2600 + Math.random() * 3000);
    live2dBlinkTimeout = setTimeout(function () {
      live2dBlinkTimeout = null;
      runOneLive2dBlink(delayMs === 120);
    }, wait);
  }

  function runOneLive2dBlink(isSecondOfDouble) {
    if (!da.state.live2dActive || !da.state.live2dPlayer || typeof da.state.live2dPlayer.setParameter !== 'function') return;
    if (da.state.live2dPoseKey === 'sleepy' || da.state.live2dPoseKey === 'sleepy_rub_eye') return;
    if (live2dBlinkTimer) clearInterval(live2dBlinkTimer);
    var startedAt = Date.now();
    var closeMs = 70;
    var holdMs = 45;
    var openMs = 110;
    var totalMs = closeMs + holdMs + openMs;
    live2dBlinkTimer = setInterval(function () {
      if (!da.state.live2dActive || !da.state.live2dPlayer || da.state.live2dPoseKey === 'sleepy' || da.state.live2dPoseKey === 'sleepy_rub_eye') {
        stopLive2dAutoBlink(true);
        return;
      }
      var elapsed = Date.now() - startedAt;
      var v = 1;
      if (elapsed < closeMs) {
        var p = elapsed / closeMs;
        v = 1 - p * p;
      } else if (elapsed < closeMs + holdMs) {
        v = 0;
      } else if (elapsed < totalMs) {
        var q = (elapsed - closeMs - holdMs) / openMs;
        v = 1 - (1 - q) * (1 - q);
      } else {
        v = 1;
        clearInterval(live2dBlinkTimer);
        live2dBlinkTimer = null;
        try {
          da.state.live2dPlayer.setParameter('ParamEyeLOpen', 1);
          da.state.live2dPlayer.setParameter('ParamEyeROpen', 1);
        } catch (e) {}
        if (!isSecondOfDouble && Math.random() < 0.18) {
          scheduleNextLive2dBlink(120);
        } else {
          scheduleNextLive2dBlink();
        }
        return;
      }
      try {
        da.state.live2dPlayer.setParameter('ParamEyeLOpen', v);
        da.state.live2dPlayer.setParameter('ParamEyeROpen', v);
      } catch (e) {}
    }, 16);
  }

  function applyLive2dMood(moodKey) {
    if (!da.state.live2dActive || !da.state.live2dPlayer) return;
    var key = typeof moodKey === 'string' ? moodKey : 'idle';
    var expr = Object.prototype.hasOwnProperty.call(LIVE2D_MOOD_EXPRESSION_MAP, key)
      ? LIVE2D_MOOD_EXPRESSION_MAP[key]
      : null;
    if (key === 'sleepy' || key === 'sleepy_rub_eye') {
      stopLive2dAutoBlink(true);
    }
    try {
      if (typeof da.state.live2dPlayer.expression === 'function') {
        da.state.live2dPlayer.expression(expr);
      }
      if ((key === 'sleepy' || key === 'sleepy_rub_eye') && typeof da.state.live2dPlayer.lookAt === 'function') {
        da.state.live2dPlayer.lookAt(0, key === 'sleepy' ? -0.35 : -0.15);
      }
    } catch (e) {}
    startLive2dPoseMotion(key);
    if (key !== 'sleepy' && key !== 'sleepy_rub_eye' && !live2dBlinkTimeout && !live2dBlinkTimer) {
      scheduleNextLive2dBlink();
    }
  }

  function disableLive2dFallback() {
    stopLive2dAutoBlink(false);
    stopLive2dPoseMotion(false);
    stopLive2dLipSync();
    if (da.state.live2dPlayer && typeof da.state.live2dPlayer.stop === 'function') {
      try { da.state.live2dPlayer.stop(); } catch (e) {}
    }
    live2dRunning = false;
    da.state.live2dActive = false;
    if (document.body) {
      document.body.classList.remove('live2d-active');
    }
  }

  function syncLive2dPlayback() {
    if (!da.state.live2dActive || !da.state.live2dPlayer) return;
    if (!live2dRunning && typeof da.state.live2dPlayer.start === 'function') {
      try { da.state.live2dPlayer.start(); } catch (e) {}
      live2dRunning = true;
    }
  }

  async function initLive2dAvatar() {
    if (!da.desktopModeActive || !da.el.petLive2dCanvasEl) return;
    if (!window.electronPet || typeof window.electronPet.loadLive2dBundle !== 'function') return;
    var blobUrl = '';
    try {
      var bundle = await window.electronPet.loadLive2dBundle();
      if (!bundle || !bundle.ok || !bundle.jsText || !bundle.wasmBytes || !bundle.rigBytes) {
        return;
      }
      var wasmBytes = da.toUint8Array(bundle.wasmBytes);
      var rigBytes = da.toUint8Array(bundle.rigBytes);
      if (!wasmBytes || !rigBytes) return;

      blobUrl = URL.createObjectURL(new Blob([bundle.jsText], { type: 'text/javascript' }));
      var mod = await import(blobUrl);
      if (!mod || !mod.P2LPlayer || typeof mod.P2LPlayer.fromBytes !== 'function') {
        return;
      }
      var wasmResult = await WebAssembly.instantiate(wasmBytes, {});
      var player = await mod.P2LPlayer.fromBytes(da.el.petLive2dCanvasEl, wasmResult.instance.exports, rigBytes);

      da.el.petLive2dCanvasEl.addEventListener('webglcontextlost', function (ev) {
        ev.preventDefault();
        disableLive2dFallback();
      });

      da.state.live2dPlayer = player;
      da.state.live2dActive = true;
      document.body.classList.add('live2d-active');
      da.syncLive2dOutfitParams();
      da.applyLive2dMood(da.state.currentDesktopAvatarMood);
      syncLive2dPlayback();

      if (typeof window.electronPet.onCursorGaze === 'function') {
        window.electronPet.onCursorGaze(function (gaze) {
          if (!da.state.live2dActive || !da.state.live2dPlayer || !gaze) return;
          if (da.state.currentGazeTrackingMode === 'off') return;
          if (da.state.currentDesktopAvatarMood === 'sleepy' || da.state.live2dPoseKey === 'sleepy_rub_eye') return;
          var gx = Number(gaze.x);
          var gy = Number(gaze.y);
          if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
          try { da.state.live2dPlayer.lookAt(gx, gy); } catch (e) {}
        });
      }
    } catch (err) {
      console.warn('[DesktopAdapter] Live2D init failed, falling back to WebP sprites:', err);
      disableLive2dFallback();
    } finally {
      if (blobUrl) {
        try { URL.revokeObjectURL(blobUrl); } catch (e) {}
      }
    }
  }

  da.triggerLive2dSpeak = triggerLive2dSpeak;
  da.applyLive2dMood = applyLive2dMood;
  da.initLive2dAvatar = initLive2dAvatar;
})();
