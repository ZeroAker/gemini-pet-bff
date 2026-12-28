/* [DESKTOP-ADAPTER-ONLY] Do not modify during standard Web Self-Upgrade */
    // ==================== [DESKTOP_ADAPTER] ====================
    (function () {
      var WINDOW_LAYER_STORAGE_KEY = 'pet_window_layer';
      var GAZE_TRACKING_STORAGE_KEY = 'pet_gaze_tracking_mode';
      var GAZE_RADIUS_STORAGE_KEY = 'pet_gaze_radius';
      var OUTFIT_STORAGE_KEY = 'pet_outfit_mode';
      var XMAS_MUSTACHE_STORAGE_KEY = 'pet_xmas_mustache';
      var petStageEl = document.getElementById('petStage');
      var petLive2dCanvasEl = document.getElementById('petLive2dCanvas');
      var petAvatarImgEl = document.getElementById('petAvatarImg');
      var petBreatheEl = document.getElementById('petBreatheLayer');
      var petReactEl = document.getElementById('petReactLayer');
      var avatarComicBubbleEl = document.getElementById('avatarComicBubble');
      var avatarComicBubbleContentEl = document.getElementById('avatarComicBubbleContent');
      var windowLayerFieldEl = document.getElementById('windowLayerField');
      var windowLayerSelectEl = document.getElementById('windowLayerSelect');
      var windowLayerHintEl = document.getElementById('windowLayerHint');
      var gazeTrackingFieldEl = document.getElementById('gazeTrackingField');
      var gazeTrackingSelectEl = document.getElementById('gazeTrackingSelect');
      var gazeTrackingHintEl = document.getElementById('gazeTrackingHint');
      var gazeRadiusWrapEl = document.getElementById('gazeRadiusWrap');
      var gazeRadiusInputEl = document.getElementById('gazeRadiusInput');
      var gazeRadiusValueEl = document.getElementById('gazeRadiusValue');
      var outfitFieldEl = document.getElementById('outfitField');
      var outfitSelectEl = document.getElementById('outfitSelect');
      var xmasMustacheWrapEl = document.getElementById('xmasMustacheWrap');
      var xmasMustacheChkEl = document.getElementById('xmasMustacheChk');
      var waSettingsSectionEl = document.getElementById('waSettingsSection');
      var waStatusBadgeEl = document.getElementById('waStatusBadge');
      var waStatusDetailEl = document.getElementById('waStatusDetail');
      var waQrWrapEl = document.getElementById('waQrWrap');
      var waQrImgEl = document.getElementById('waQrImg');
      var waConnectBtnEl = document.getElementById('waConnectBtn');
      var waDisconnectBtnEl = document.getElementById('waDisconnectBtn');
      var screenAttachBtnEl = document.getElementById('screenAttachBtn');
      var visionSettingsSectionEl = document.getElementById('visionSettingsSection');
      var visionStatusBadgeEl = document.getElementById('visionStatusBadge');
      var visionStatusDetailEl = document.getElementById('visionStatusDetail');
      var visionOllamaUrlInputEl = document.getElementById('visionOllamaUrlInput');
      var visionModelInputEl = document.getElementById('visionModelInput');
      var visionCloudFallbackChkEl = document.getElementById('visionCloudFallbackChk');
      var visionProactiveChkEl = document.getElementById('visionProactiveChk');
      var visionCompanionModeSelectEl = document.getElementById('visionCompanionModeSelect');
      var standardCompanionConfigWrapEl = document.getElementById('standardCompanionConfigWrap');
      var visionCooldownInputEl = document.getElementById('visionCooldownInput');
      var visionSensitivitySelectEl = document.getElementById('visionSensitivitySelect');
      var visionResolutionSelectEl = document.getElementById('visionResolutionSelect');
      var visionCropModeSelectEl = document.getElementById('visionCropModeSelect');
      var visionReactionModelSelectEl = document.getElementById('visionReactionModelSelect');
      var visionAppHintsInputEl = document.getElementById('visionAppHintsInput');
      var visionHintsPathEl = document.getElementById('visionHintsPath');
      var visionHintsStatusEl = document.getElementById('visionHintsStatus');
      var visionOpenHintsBtnEl = document.getElementById('visionOpenHintsBtn');
      var visionOpenVlmPromptsBtnEl = document.getElementById('visionOpenVlmPromptsBtn');
      var visionOpenPetStyleBtnEl = document.getElementById('visionOpenPetStyleBtn');
      var visionReloadHintsBtnEl = document.getElementById('visionReloadHintsBtn');
      var visionSaveHintsBtnEl = document.getElementById('visionSaveHintsBtn');
      var visionDebugBtnEl = document.getElementById('visionDebugBtn');
      var visionRefreshBtnEl = document.getElementById('visionRefreshBtn');
      var visionTestBtnEl = document.getElementById('visionTestBtn');
      var visionProactiveTestBtnEl = document.getElementById('visionProactiveTestBtn');
      var actionsSettingsSectionEl = document.getElementById('actionsSettingsSection');
      var actionsStatusBadgeEl = document.getElementById('actionsStatusBadge');
      var actionsEnabledChkEl = document.getElementById('actionsEnabledChk');
      var actionsGuiEnabledChkEl = document.getElementById('actionsGuiEnabledChk');
      var actionsWorkspaceInputEl = document.getElementById('actionsWorkspaceInput');
      var screenAttachActive = false;
      var isReactingToScreen = false;
      var DESKTOP_CONTROL_FEATURE_ENABLED = false;
      var activeActionProgressHandler = null;
      var cachedActionsConfig = {
        enabled: false,
        guiEnabled: false,
        workspaceDir: ''
      };
      var cachedVisionConfig = {
        ollamaUrl: 'http://127.0.0.1:11434',
        model: 'qwen3.5:9b',
        resolution: '1440p',
        cropMode: 'active_window',
        reactionModel: 'balanced',
        allowCloudFallback: false,
        companionMode: 'off',
        proactiveEnabled: false,
        proactiveCooldownSec: 120,
        proactiveSensitivity: 'balanced',
        appHints: []
      };
      var SCREEN_INTENT_PATTERN = /睇下我畫面|睇下個畫面|睇下螢幕|睇下個螢幕|睇下電腦畫面|睇畫面|畫面有咩|畫面發生咩|畫面做緊咩|螢幕有咩|螢幕發生咩|呢個error|呢個報錯|幫我睇畫面|look at my screen|what'?s on my screen/i;
      var CLOUD_DETAIL_PATTERN = /原圖|細字|精準睇圖|高清睇/i;

      function isGenuineElectronClient() {
        return Boolean(
          typeof window !== 'undefined' &&
          window.electronPet &&
          window.electronPet.isElectron === true
        );
      }

      function detectDesktopMode() {
        return isGenuineElectronClient();
      }

      var desktopModeActive = detectDesktopMode();
      var currentDesktopAvatarMood = 'idle';
      var sleepyWakeTimer = null;
      var SLEEPY_WAKE_DURATION_MS = 1800;
      var lastPanelToggleAt = 0;
      var panelCloseTimer = null;
      var comicBubbleFadeTimer = null;
      var comicBubbleRemoveTimer = null;
      var lastShownComicBubbleSignature = '';
      var lastShownComicBubbleAt = 0;
      var recentComicBubbleDedupMap = {};
      var currentComicBubbleReaction = null;
      var isPollingWaAlerts = false;
      var supportsClickThrough = Boolean(
        typeof window !== 'undefined' &&
        window.electronPet &&
        typeof window.electronPet.setIgnoreMouseEvents === 'function'
      );
      var lastElectronMouseIgnored = null;
      var LIVE2D_MOOD_EXPRESSION_MAP = {
        idle: null,
        happy: 'smile',
        thinking: 'thinking',
        sleepy: 'sleepy',
        sleepy_rub_eye: 'rub_eye',
        caring: 'shy',
        crashed: 'gloom'
      };
      var live2dPlayer = null;
      var live2dActive = false;
      var live2dRunning = false;
      var live2dLipSyncTimer = null;
      var live2dLipSyncUntil = 0;
      var live2dPoseTimer = null;
      var live2dPoseKey = 'idle';
      var live2dPoseStartedAt = 0;
      var currentGazeTrackingMode = 'global';
      var currentGazeRadius = 220;
      var currentOutfitMode = 'default';
      var currentXmasMustache = true;

      function toUint8Array(value) {
        if (!value) return null;
        if (value instanceof Uint8Array) return value;
        if (value instanceof ArrayBuffer) return new Uint8Array(value);
        if (ArrayBuffer.isView(value)) {
          return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
        }
        return null;
      }

      function stopLive2dLipSync() {
        if (live2dLipSyncTimer) {
          clearInterval(live2dLipSyncTimer);
          live2dLipSyncTimer = null;
        }
        live2dLipSyncUntil = 0;
        if (live2dActive && live2dPlayer && typeof live2dPlayer.lipSync === 'function') {
          try { live2dPlayer.lipSync(0); } catch (e) {}
        }
      }

      function triggerLive2dSpeak(text) {
        if (!live2dActive || !live2dPlayer) return;
        if (typeof live2dPlayer.lipSync !== 'function') return;
        var len = typeof text === 'string' ? text.trim().length : 0;
        var durationMs = Math.min(5500, Math.max(1200, len * 85));
        live2dLipSyncUntil = Date.now() + durationMs;
        if (live2dLipSyncTimer) return;
        live2dLipSyncTimer = setInterval(function () {
          if (!live2dActive || !live2dPlayer || Date.now() >= live2dLipSyncUntil) {
            stopLive2dLipSync();
            return;
          }
          var t = Date.now() / 85;
          var wave = 0.25 + 0.65 * Math.abs(Math.sin(t) * Math.cos(t * 0.41));
          try { live2dPlayer.lipSync(wave); } catch (e) {}
        }, 65);
      }

      function stopLive2dPoseMotion(resetParams) {
        if (live2dPoseTimer) {
          clearInterval(live2dPoseTimer);
          live2dPoseTimer = null;
        }
        if (resetParams && live2dActive && live2dPlayer && typeof live2dPlayer.setParameter === 'function') {
          try {
            live2dPlayer.setParameter('ParamRubOffset', 0);
            live2dPlayer.setParameter('ParamAngleZ', 0);
            live2dPlayer.setParameter('ParamAngleY', 0);
          } catch (e) {}
        }
      }

      function startLive2dPoseMotion(poseKey) {
        stopLive2dPoseMotion(false);
        live2dPoseKey = poseKey || 'idle';
        live2dPoseStartedAt = Date.now();
        if (!live2dActive || !live2dPlayer || typeof live2dPlayer.setParameter !== 'function') return;

        if (poseKey !== 'thinking' && poseKey !== 'sleepy' && poseKey !== 'sleepy_rub_eye') {
          try {
            live2dPlayer.setParameter('ParamRubOffset', 0);
            live2dPlayer.setParameter('ParamAngleZ', 0);
          } catch (e) {}
          return;
        }

        var tick = function () {
          if (!live2dActive || !live2dPlayer) {
            stopLive2dPoseMotion(false);
            return;
          }
          var t = (Date.now() - live2dPoseStartedAt) / 1000;
          try {
            if (live2dPoseKey === 'sleepy_rub_eye') {
              live2dPlayer.setParameter('ParamRubOffset', Math.sin(t * 9.5));
              live2dPlayer.setParameter('ParamAngleZ', -5 + Math.sin(t * 4.5) * 2.5);
              live2dPlayer.setParameter('ParamAngleY', -4 + Math.cos(t * 3.5) * 2);
            } else if (live2dPoseKey === 'sleepy') {
              live2dPlayer.setParameter('ParamRubOffset', 0);
              live2dPlayer.setParameter('ParamAngleZ', Math.sin(t * 0.45) * 5.5);
              live2dPlayer.setParameter('ParamAngleY', -10 + Math.sin(t * 0.75) * 4.5);
              live2dPlayer.setParameter('ParamBreath', 0.5 + 0.5 * Math.sin(t * 0.95));
            } else if (live2dPoseKey === 'thinking') {
              live2dPlayer.setParameter('ParamRubOffset', 0);
              live2dPlayer.setParameter('ParamAngleZ', -8 + Math.sin(t * 0.9) * 3.2);
              live2dPlayer.setParameter('ParamAngleY', 4 + Math.cos(t * 0.7) * 2);
            }
          } catch (e) {}
        };
        tick();
        live2dPoseTimer = setInterval(tick, 33);
      }

      function applyLive2dMood(moodKey) {
        if (!live2dActive || !live2dPlayer) return;
        var key = typeof moodKey === 'string' ? moodKey : 'idle';
        var expr = Object.prototype.hasOwnProperty.call(LIVE2D_MOOD_EXPRESSION_MAP, key)
          ? LIVE2D_MOOD_EXPRESSION_MAP[key]
          : null;
        try {
          if (typeof live2dPlayer.expression === 'function') {
            live2dPlayer.expression(expr);
          }
          if ((key === 'sleepy' || key === 'sleepy_rub_eye') && typeof live2dPlayer.lookAt === 'function') {
            live2dPlayer.lookAt(0, key === 'sleepy' ? -0.35 : -0.15);
          }
        } catch (e) {}
        startLive2dPoseMotion(key);
      }

      function disableLive2dFallback() {
        stopLive2dPoseMotion(false);
        stopLive2dLipSync();
        if (live2dPlayer && typeof live2dPlayer.stop === 'function') {
          try { live2dPlayer.stop(); } catch (e) {}
        }
        live2dRunning = false;
        live2dActive = false;
        if (document.body) {
          document.body.classList.remove('live2d-active');
        }
      }

      function syncLive2dPlayback() {
        if (!live2dActive || !live2dPlayer) return;
        if (!live2dRunning && typeof live2dPlayer.start === 'function') {
          try { live2dPlayer.start(); } catch (e) {}
          live2dRunning = true;
        }
      }

      async function initLive2dAvatar() {
        if (!desktopModeActive || !petLive2dCanvasEl) return;
        if (!window.electronPet || typeof window.electronPet.loadLive2dBundle !== 'function') return;
        var blobUrl = '';
        try {
          var bundle = await window.electronPet.loadLive2dBundle();
          if (!bundle || !bundle.ok || !bundle.jsText || !bundle.wasmBytes || !bundle.rigBytes) {
            return;
          }
          var wasmBytes = toUint8Array(bundle.wasmBytes);
          var rigBytes = toUint8Array(bundle.rigBytes);
          if (!wasmBytes || !rigBytes) return;

          blobUrl = URL.createObjectURL(new Blob([bundle.jsText], { type: 'text/javascript' }));
          var mod = await import(blobUrl);
          if (!mod || !mod.P2LPlayer || typeof mod.P2LPlayer.fromBytes !== 'function') {
            return;
          }
          var wasmResult = await WebAssembly.instantiate(wasmBytes, {});
          var player = await mod.P2LPlayer.fromBytes(petLive2dCanvasEl, wasmResult.instance.exports, rigBytes);

          petLive2dCanvasEl.addEventListener('webglcontextlost', function (ev) {
            ev.preventDefault();
            disableLive2dFallback();
          });

          live2dPlayer = player;
          live2dActive = true;
          document.body.classList.add('live2d-active');
          syncLive2dOutfitParams();
          applyLive2dMood(currentDesktopAvatarMood);
          syncLive2dPlayback();

          if (typeof window.electronPet.onCursorGaze === 'function') {
            window.electronPet.onCursorGaze(function (gaze) {
              if (!live2dActive || !live2dPlayer || !gaze) return;
              if (currentGazeTrackingMode === 'off') return;
              if (currentDesktopAvatarMood === 'sleepy' || live2dPoseKey === 'sleepy_rub_eye') return;
              var gx = Number(gaze.x);
              var gy = Number(gaze.y);
              if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
              try { live2dPlayer.lookAt(gx, gy); } catch (e) {}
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

      function normalizeGazeTrackingMode(mode) {
        var val = String(mode || '').toLowerCase().trim();
        if (val === 'hover' || val === 'off') return val;
        return 'global';
      }

      function getGazeTrackingModeSetting() {
        try {
          var saved = localStorage.getItem(GAZE_TRACKING_STORAGE_KEY);
          if (!saved) return 'global';
          return normalizeGazeTrackingMode(saved);
        } catch (e) {
          return 'global';
        }
      }

      function updateGazeTrackingHint(mode) {
        if (!gazeTrackingHintEl) return;
        var m = normalizeGazeTrackingMode(mode);
        if (m === 'hover') {
          gazeTrackingHintEl.textContent = '目前為「靠近本體追蹤」：只有滑鼠進入桌寵本體半徑範圍內先會跟隨（唔計對話框／氣泡），離開後自動回正。';
        } else if (m === 'off') {
          gazeTrackingHintEl.textContent = '目前為「已關閉」：桌寵唔會跟隨滑鼠，保持正面自然望前。';
        } else {
          gazeTrackingHintEl.textContent = '目前為「全局追蹤」：桌寵眼珠同頭部會跟隨成個螢幕游標（打機模式都照常追蹤）。';
        }
      }

      function normalizeGazeRadius(radius) {
        var num = Number(radius);
        if (!Number.isFinite(num)) return 220;
        return Math.round(Math.min(500, Math.max(100, num)) / 10) * 10;
      }

      function getGazeRadiusSetting() {
        try {
          var saved = localStorage.getItem(GAZE_RADIUS_STORAGE_KEY);
          if (!saved) return 220;
          return normalizeGazeRadius(saved);
        } catch (e) {
          return 220;
        }
      }

      function syncGazeRadiusUi() {
        if (gazeRadiusWrapEl) {
          gazeRadiusWrapEl.style.display = currentGazeTrackingMode === 'hover' ? 'block' : 'none';
        }
        if (gazeRadiusInputEl && Number(gazeRadiusInputEl.value) !== currentGazeRadius) {
          gazeRadiusInputEl.value = String(currentGazeRadius);
        }
        if (gazeRadiusValueEl) {
          gazeRadiusValueEl.textContent = currentGazeRadius + 'px';
        }
      }

      function normalizeOutfitMode(mode) {
        return String(mode || '').toLowerCase().trim() === 'xmas' ? 'xmas' : 'default';
      }

      function getOutfitModeSetting() {
        try {
          return normalizeOutfitMode(localStorage.getItem(OUTFIT_STORAGE_KEY));
        } catch (e) {
          return 'default';
        }
      }

      function getXmasMustacheSetting() {
        try {
          var saved = localStorage.getItem(XMAS_MUSTACHE_STORAGE_KEY);
          if (saved === null) return true;
          return saved !== 'false' && saved !== '0';
        } catch (e) {
          return true;
        }
      }

      function syncLive2dOutfitParams() {
        if (!live2dActive || !live2dPlayer || typeof live2dPlayer.setParameter !== 'function') return;
        var isXmas = currentOutfitMode === 'xmas';
        var showMustache = isXmas && currentXmasMustache;
        try {
          live2dPlayer.setParameter('ParamOutfitXmas', isXmas ? 1 : 0);
          live2dPlayer.setParameter('ParamXmasMustache', showMustache ? 1 : 0);
        } catch (e) {}
      }

      function syncOutfitUi() {
        if (outfitSelectEl && outfitSelectEl.value !== currentOutfitMode) {
          outfitSelectEl.value = currentOutfitMode;
        }
        if (xmasMustacheWrapEl) {
          xmasMustacheWrapEl.style.display = currentOutfitMode === 'xmas' ? 'flex' : 'none';
        }
        if (xmasMustacheChkEl) {
          xmasMustacheChkEl.checked = Boolean(currentXmasMustache);
        }
      }

      function persistDisplaySettingsToElectron(patch) {
        if (!desktopModeActive || !window.electronPet || typeof window.electronPet.saveSettings !== 'function') return;
        Promise.resolve(
          typeof window.electronPet.getSettings === 'function'
            ? window.electronPet.getSettings()
            : {}
        ).then(function (cur) {
          var base = cur && typeof cur === 'object' ? cur : {};
          return window.electronPet.saveSettings({
            avatarScale: Number(base.avatarScale) || 1,
            bubbleScale: Number(base.bubbleScale) || 1,
            gazeTrackingMode: patch.gazeTrackingMode !== undefined ? patch.gazeTrackingMode : currentGazeTrackingMode,
            gazeRadius: patch.gazeRadius !== undefined ? patch.gazeRadius : currentGazeRadius,
            outfitMode: patch.outfitMode !== undefined ? patch.outfitMode : currentOutfitMode,
            xmasMustache: patch.xmasMustache !== undefined ? patch.xmasMustache : currentXmasMustache
          });
        }).catch(function () {});
      }

      function applyOutfitSettings(outfitMode, mustacheEnabled, shouldPersistToElectron) {
        currentOutfitMode = normalizeOutfitMode(outfitMode);
        if (typeof mustacheEnabled === 'boolean') {
          currentXmasMustache = mustacheEnabled;
        }
        try {
          localStorage.setItem(OUTFIT_STORAGE_KEY, currentOutfitMode);
          localStorage.setItem(XMAS_MUSTACHE_STORAGE_KEY, currentXmasMustache ? 'true' : 'false');
        } catch (e) {}
        syncOutfitUi();
        syncLive2dOutfitParams();
        if (shouldPersistToElectron) {
          persistDisplaySettingsToElectron({
            outfitMode: currentOutfitMode,
            xmasMustache: currentXmasMustache
          });
        }
      }

      function persistGazeSettingsToElectron(mode, radius) {
        persistDisplaySettingsToElectron({
          gazeTrackingMode: mode,
          gazeRadius: radius
        });
      }

      function applyGazeRadius(radius, shouldPersistToElectron) {
        var r = normalizeGazeRadius(radius);
        currentGazeRadius = r;
        try {
          localStorage.setItem(GAZE_RADIUS_STORAGE_KEY, String(r));
        } catch (e) {}
        syncGazeRadiusUi();
        if (shouldPersistToElectron) {
          persistGazeSettingsToElectron(currentGazeTrackingMode, r);
        }
        return r;
      }

      function applyGazeTrackingMode(mode, shouldPersistToElectron) {
        var m = normalizeGazeTrackingMode(mode);
        currentGazeTrackingMode = m;
        try {
          localStorage.setItem(GAZE_TRACKING_STORAGE_KEY, m);
        } catch (e) {}
        if (gazeTrackingSelectEl && gazeTrackingSelectEl.value !== m) {
          gazeTrackingSelectEl.value = m;
        }
        updateGazeTrackingHint(m);
        syncGazeRadiusUi();
        if (m === 'off' && live2dActive && live2dPlayer && typeof live2dPlayer.lookAt === 'function') {
          if (currentDesktopAvatarMood !== 'sleepy' && live2dPoseKey !== 'sleepy_rub_eye') {
            try { live2dPlayer.lookAt(0, 0); } catch (e) {}
          }
        }
        if (shouldPersistToElectron) {
          persistGazeSettingsToElectron(m, currentGazeRadius);
        }
        return m;
      }

      function normalizeWindowLayer(layer) {
        var val = String(layer || '').toLowerCase().trim();
        if (val === 'normal' || val === 'default' || val === 'false' || val === '0') {
          return 'normal';
        }
        return 'top';
      }

      function getWindowLayerSetting() {
        try {
          var saved = localStorage.getItem(WINDOW_LAYER_STORAGE_KEY);
          if (!saved) return 'top';
          return normalizeWindowLayer(saved);
        } catch (e) {
          return 'top';
        }
      }

      function updateWindowLayerHint(layer) {
        if (!windowLayerHintEl) return;
        var normalized = normalizeWindowLayer(layer);
        if (normalized === 'top') {
          windowLayerHintEl.textContent = '目前為「永遠置頂」：桌寵容器與漫畫氣泡保持最高層級 (z-index: 99999)，並通知桌面外殼置頂 (screen-saver / floating)。';
        } else {
          windowLayerHintEl.textContent = '目前為「一般層級」：桌寵依一般視窗順序顯示，不強制覆蓋其他應用程式視窗。';
        }
      }

      function applyWindowLayer(layer, shouldPersist) {
        var normalized = normalizeWindowLayer(layer);
        var isTop = normalized === 'top';
        var electronLevel = isTop ? 'screen-saver' : 'normal';

        if (shouldPersist !== false) {
          try {
            localStorage.setItem(WINDOW_LAYER_STORAGE_KEY, normalized);
          } catch (e) {}
        }

        if (windowLayerSelectEl && windowLayerSelectEl.value !== normalized) {
          windowLayerSelectEl.value = normalized;
        }
        updateWindowLayerHint(normalized);

        if (!desktopModeActive) {
          return normalized;
        }

        if (document.documentElement) {
          document.documentElement.classList.toggle('window-layer-top', isTop);
          document.documentElement.classList.toggle('window-layer-normal', !isTop);
          document.documentElement.setAttribute('data-window-layer', normalized);
        }
        if (document.body) {
          document.body.classList.toggle('window-layer-top', isTop);
          document.body.classList.toggle('window-layer-normal', !isTop);
          document.body.setAttribute('data-window-layer', normalized);
        }

        if (petStageEl) {
          petStageEl.style.zIndex = isTop ? '99999' : '120';
        }
        if (avatarComicBubbleEl) {
          avatarComicBubbleEl.style.zIndex = isTop ? '99999' : '145';
        }
        var desktopBubbleEl = document.getElementById('desktopChatBubble');
        if (desktopBubbleEl) {
          desktopBubbleEl.style.zIndex = isTop ? '99998' : '130';
        }

        try {
          if (typeof window !== 'undefined') {
            if (window.electronAPI) {
              if (typeof window.electronAPI.setWindowLayer === 'function') {
                window.electronAPI.setWindowLayer(normalized, electronLevel);
              }
              if (typeof window.electronAPI.setAlwaysOnTop === 'function') {
                window.electronAPI.setAlwaysOnTop(isTop, electronLevel);
              }
            }
            if (window.electronPet) {
              if (typeof window.electronPet.setWindowLayer === 'function') {
                window.electronPet.setWindowLayer(normalized, electronLevel);
              } else if (typeof window.electronPet.setAlwaysOnTop === 'function') {
                window.electronPet.setAlwaysOnTop(isTop, electronLevel);
              }
            }
            if (typeof window.postMessage === 'function') {
              window.postMessage({
                type: 'SET_WINDOW_LAYER',
                layer: normalized,
                alwaysOnTop: isTop,
                level: electronLevel
              }, '*');
            }
          }
        } catch (e) {}

        return normalized;
      }

      function preloadDesktopAvatarLayers() {
        if (!desktopModeActive || !petReactEl) return;
        var imgs = petReactEl.querySelectorAll('.pet-avatar-img[data-emotion]');
        for (var i = 0; i < imgs.length; i++) {
          (function (img) {
            img.onerror = function () {
              if (!desktopModeActive) return;
              var curSrc = img.getAttribute('src') || '';
              if (curSrc && curSrc !== '/avatar/idle.webp') {
                img.src = '/avatar/idle.webp';
              }
            };
            var dataSrc = img.getAttribute('data-src');
            if (dataSrc && !img.getAttribute('src')) {
              img.src = dataSrc;
            }
          })(imgs[i]);
        }
      }

      function applyDesktopAvatarLayer(emotionKey) {
        if (!petReactEl) return;
        if (live2dActive) {
          applyLive2dMood(emotionKey);
        } else {
          var imgs = petReactEl.querySelectorAll('.pet-avatar-img[data-emotion]');
          var matched = false;
          for (var i = 0; i < imgs.length; i++) {
            var isTarget = imgs[i].getAttribute('data-emotion') === emotionKey;
            imgs[i].classList.toggle('active', isTarget);
            if (isTarget) matched = true;
          }
          if (!matched && petAvatarImgEl) {
            petAvatarImgEl.classList.add('active');
          }
        }
        petReactEl.classList.remove('fx-chibi-pop');
        void petReactEl.offsetWidth;
        petReactEl.classList.add('fx-chibi-pop');
      }

      function setDesktopMood(mood) {
        if (!desktopModeActive) return;
        var m = typeof normalizeMood === 'function' ? normalizeMood(mood) : String(mood || 'idle').toLowerCase();
        if (currentDesktopAvatarMood === m) {
          return;
        }
        var prevMood = currentDesktopAvatarMood;
        currentDesktopAvatarMood = m;

        var validList = (typeof VALID_MOODS !== 'undefined' && Array.isArray(VALID_MOODS))
          ? VALID_MOODS
          : ['idle', 'happy', 'thinking', 'sleepy', 'caring', 'crashed'];

        if (petStageEl) {
          validList.forEach(function (k) {
            petStageEl.classList.remove('mood-' + k);
          });
          petStageEl.classList.add('mood-' + m);
        }
        if (petBreatheEl) {
          validList.forEach(function (k) {
            petBreatheEl.classList.remove('mood-' + k);
          });
          petBreatheEl.classList.add('mood-' + m);
        }

        if (m === 'sleepy') {
          if (sleepyWakeTimer) {
            clearTimeout(sleepyWakeTimer);
            sleepyWakeTimer = null;
          }
          applyDesktopAvatarLayer('sleepy');
          return;
        }

        if (sleepyWakeTimer) {
          return;
        }

        if (prevMood === 'sleepy') {
          applyDesktopAvatarLayer('sleepy_rub_eye');
          sleepyWakeTimer = setTimeout(function () {
            sleepyWakeTimer = null;
            applyDesktopAvatarLayer(currentDesktopAvatarMood);
          }, SLEEPY_WAKE_DURATION_MS);
          return;
        }

        applyDesktopAvatarLayer(m);
      }

      function buildComicBubbleSignature(text, stickerObj) {
        var cleanText = typeof text === 'string' ? text.trim() : '';
        var stickerKey = (stickerObj && (stickerObj.id || stickerObj.url)) ? String(stickerObj.id || stickerObj.url) : '';
        return cleanText + '||' + stickerKey;
      }

      function pruneComicBubbleDedupMap(now) {
        var keys = Object.keys(recentComicBubbleDedupMap);
        if (keys.length <= 120) return;
        keys.forEach(function (k) {
          var ttl = k.indexOf('id:') === 0 ? 86400000 : 180000;
          if (!recentComicBubbleDedupMap[k] || (now - recentComicBubbleDedupMap[k] >= ttl)) {
            delete recentComicBubbleDedupMap[k];
          }
        });
      }

      function markComicBubbleShown(text, stickerObj, customId) {
        var now = Date.now();
        var sig = buildComicBubbleSignature(text, stickerObj);
        if (sig && sig !== '||') {
          lastShownComicBubbleSignature = sig;
          lastShownComicBubbleAt = now;
          recentComicBubbleDedupMap['sig:' + sig] = now;
        }
        if (customId) {
          recentComicBubbleDedupMap['id:' + String(customId)] = now;
        }
        pruneComicBubbleDedupMap(now);
      }

      function isDuplicateComicBubble(text, stickerObj, customId) {
        var now = Date.now();
        if (customId) {
          var idKey = 'id:' + String(customId);
          if (recentComicBubbleDedupMap[idKey] && (now - recentComicBubbleDedupMap[idKey] < 86400000)) {
            return true;
          }
        }
        var sig = buildComicBubbleSignature(text, stickerObj);
        if (sig && sig !== '||') {
          if (lastShownComicBubbleSignature === sig && (now - lastShownComicBubbleAt < 180000)) {
            return true;
          }
          var sigKey = 'sig:' + sig;
          if (recentComicBubbleDedupMap[sigKey] && (now - recentComicBubbleDedupMap[sigKey] < 180000)) {
            return true;
          }
        }
        return false;
      }

      function isDesktopChatBubbleClosed() {
        if (!desktopModeActive) return false;
        var bubbleEl = document.getElementById('desktopChatBubble');
        if (!bubbleEl) return true;
        if (document.body.classList.contains('panel-collapsed') || document.body.classList.contains('panel-closing')) {
          return true;
        }
        if (bubbleEl.classList.contains('hidden') || bubbleEl.classList.contains('closed')) {
          return true;
        }
        return false;
      }

      function hideAvatarComicBubble(immediate) {
        if (!desktopModeActive) return;
        if (comicBubbleFadeTimer) {
          clearTimeout(comicBubbleFadeTimer);
          comicBubbleFadeTimer = null;
        }
        if (comicBubbleRemoveTimer) {
          clearTimeout(comicBubbleRemoveTimer);
          comicBubbleRemoveTimer = null;
        }
        if (!avatarComicBubbleEl) return;
        var shouldRestoreCollapsedWindow = function () {
          if (
            desktopModeActive &&
            document.body.classList.contains('panel-collapsed') &&
            !document.body.classList.contains('panel-closing') &&
            window.electronPet &&
            typeof window.electronPet.setExpanded === 'function'
          ) {
            window.electronPet.setExpanded(false);
          }
        };
        if (immediate) {
          currentComicBubbleReaction = null;
          avatarComicBubbleEl.classList.remove('show', 'hiding');
          shouldRestoreCollapsedWindow();
          return;
        }
        if (avatarComicBubbleEl.classList.contains('show')) {
          currentComicBubbleReaction = null;
          avatarComicBubbleEl.classList.remove('show');
          avatarComicBubbleEl.classList.add('hiding');
          comicBubbleRemoveTimer = setTimeout(function () {
            comicBubbleRemoveTimer = null;
            if (avatarComicBubbleEl) {
              avatarComicBubbleEl.classList.remove('hiding');
            }
            shouldRestoreCollapsedWindow();
          }, 250);
        } else {
          avatarComicBubbleEl.classList.remove('hiding');
          shouldRestoreCollapsedWindow();
        }
      }

      function scheduleComicBubbleAutoHide(delayMs) {
        if (comicBubbleFadeTimer) {
          clearTimeout(comicBubbleFadeTimer);
        }
        comicBubbleFadeTimer = setTimeout(function () {
          comicBubbleFadeTimer = null;
          hideAvatarComicBubble(false);
        }, typeof delayMs === 'number' ? delayMs : 12000);
      }

      function showAvatarComicBubble(text, stickerObj, dedupId, reactionMeta) {
        if (!desktopModeActive || !avatarComicBubbleEl || !avatarComicBubbleContentEl) {
          return { shown: false, reason: 'no_dom' };
        }
        if (!isDesktopChatBubbleClosed()) {
          return { shown: false, reason: 'panel_open' };
        }

        var cleanText = typeof text === 'string' ? text.trim() : '';
        if (cleanText) {
          var comicChars = Array.from(cleanText);
          if (comicChars.length > 500) {
            cleanText = comicChars.slice(0, 500).join('') + '...';
          }
        }
        var hasSticker = Boolean(stickerObj && stickerObj.url);
        if (!cleanText && !hasSticker) {
          return { shown: false, reason: 'empty_content' };
        }

        if (isDuplicateComicBubble(cleanText, stickerObj, dedupId)) {
          return { shown: false, reason: 'duplicate' };
        }
        markComicBubbleShown(cleanText, stickerObj, dedupId);

        if (comicBubbleFadeTimer) {
          clearTimeout(comicBubbleFadeTimer);
          comicBubbleFadeTimer = null;
        }
        if (comicBubbleRemoveTimer) {
          clearTimeout(comicBubbleRemoveTimer);
          comicBubbleRemoveTimer = null;
        }

        if (
          document.body.classList.contains('panel-collapsed') &&
          window.electronPet &&
          typeof window.electronPet.setExpanded === 'function'
        ) {
          window.electronPet.setExpanded(true);
        }
        if (window.electronPet && typeof window.electronPet.ensureOnTop === 'function') {
          window.electronPet.ensureOnTop();
        }

        avatarComicBubbleContentEl.innerHTML = '';
        avatarComicBubbleContentEl.scrollTop = 0;

        if (hasSticker) {
          var stImg = document.createElement('img');
          stImg.className = 'avatar-comic-bubble-sticker';
          stImg.src = stickerObj.url;
          stImg.alt = stickerObj.meaning || stickerObj.id || '貼圖';
          stImg.draggable = false;
          avatarComicBubbleContentEl.appendChild(stImg);
        }

        if (cleanText) {
          var txtNode = document.createElement('div');
          txtNode.className = 'avatar-comic-bubble-text';
          if (typeof renderMarkdownSafe === 'function') {
            txtNode.innerHTML = renderMarkdownSafe(cleanText);
          } else {
            txtNode.textContent = cleanText;
          }
          avatarComicBubbleContentEl.appendChild(txtNode);
        }

        var quickAction =
          reactionMeta &&
          typeof reactionMeta === 'object' &&
          reactionMeta.quick_action &&
          typeof reactionMeta.quick_action === 'object' &&
          typeof reactionMeta.quick_action.label === 'string' &&
          reactionMeta.quick_action.label.trim() &&
          typeof reactionMeta.quick_action.prompt === 'string' &&
          reactionMeta.quick_action.prompt.trim()
            ? {
                label: reactionMeta.quick_action.label.trim().slice(0, 18),
                prompt: reactionMeta.quick_action.prompt.trim().slice(0, 180)
              }
            : null;

        if (quickAction) {
          var actionBtn = document.createElement('button');
          actionBtn.type = 'button';
          actionBtn.className = 'avatar-comic-action-chip';
          actionBtn.textContent = quickAction.label;
          actionBtn.title = '點擊展開對話並執行查詢';
          actionBtn.addEventListener('click', function (ev) {
            ev.stopPropagation();
            ev.preventDefault();
            var clickedReaction = currentComicBubbleReaction;
            currentComicBubbleReaction = null;
            hideAvatarComicBubble(true);
            setChatPanelCollapsed(false);
            if (clickedReaction && typeof window.setPendingQuotedReaction === 'function') {
              window.setPendingQuotedReaction(clickedReaction);
            }
            setTimeout(function () {
              var inputEl = document.getElementById('msgInput');
              var btnEl = document.getElementById('sendBtn');
              if (inputEl && btnEl) {
                inputEl.value = quickAction.prompt;
                try {
                  inputEl.dispatchEvent(new Event('input', { bubbles: true }));
                } catch (_e) {}
                btnEl.click();
              }
            }, 120);
          });
          avatarComicBubbleContentEl.appendChild(actionBtn);
        }

        currentComicBubbleReaction = (reactionMeta && typeof reactionMeta === 'object' && reactionMeta.reply)
          ? reactionMeta
          : null;
        avatarComicBubbleEl.title = currentComicBubbleReaction
          ? '點擊展開對話並引用此反應回覆'
          : '點擊展開對話面板';

        avatarComicBubbleEl.classList.remove('hiding', 'show');
        void avatarComicBubbleEl.offsetWidth;
        avatarComicBubbleEl.classList.add('show');

        if (cleanText) {
          triggerLive2dSpeak(cleanText);
        }
        scheduleComicBubbleAutoHide(quickAction ? 20000 : 12000);
        return { shown: true };
      }

      function syncElectronClickThrough(ignore) {
        if (!supportsClickThrough) return;
        var nextIgnore = Boolean(ignore);
        if (lastElectronMouseIgnored === nextIgnore) return;
        lastElectronMouseIgnored = nextIgnore;
        window.electronPet.setIgnoreMouseEvents(nextIgnore);
      }

      function setChatPanelCollapsed(collapsed) {
        if (!desktopModeActive) return;
        if (panelCloseTimer) {
          clearTimeout(panelCloseTimer);
          panelCloseTimer = null;
        }
        if (collapsed) {
          if (!document.body.classList.contains('panel-collapsed')) {
            document.body.classList.add('panel-closing');
            panelCloseTimer = setTimeout(function () {
              panelCloseTimer = null;
              document.body.classList.remove('panel-closing');
              document.documentElement.classList.add('panel-collapsed-root');
              document.body.classList.add('panel-collapsed');
              if (!supportsClickThrough && window.electronPet && typeof window.electronPet.setExpanded === 'function') {
                window.electronPet.setExpanded(false);
              }
            }, 180);
          }
          if (supportsClickThrough && window.electronPet && typeof window.electronPet.setExpanded === 'function') {
            window.electronPet.setExpanded(false);
          }
        } else {
          hideAvatarComicBubble(true);
          document.body.classList.remove('panel-closing');
          document.documentElement.classList.remove('panel-collapsed-root');
          document.body.classList.remove('panel-collapsed');
          if (window.electronPet && typeof window.electronPet.setExpanded === 'function') {
            window.electronPet.setExpanded(true);
          }
          if (window.electronPet && typeof window.electronPet.ensureOnTop === 'function') {
            window.electronPet.ensureOnTop();
          }
          if (typeof chatEl !== 'undefined' && chatEl) {
            setTimeout(function () {
              chatEl.scrollTop = chatEl.scrollHeight;
            }, 50);
          }
        }
      }

      function togglePetChatPanel() {
        if (!desktopModeActive) return;
        var now = Date.now();
        if (now - lastPanelToggleAt < 180) return;
        lastPanelToggleAt = now;
        var isCurrentlyHidden = document.body.classList.contains('panel-collapsed') || document.body.classList.contains('panel-closing');
        setChatPanelCollapsed(!isCurrentlyHidden);
      }

      function initDesktopBubbleLayout() {
        if (!desktopModeActive) {
          if (petStageEl) {
            petStageEl.style.display = 'none';
          }
          if (windowLayerFieldEl) {
            windowLayerFieldEl.style.display = 'none';
          }
          if (gazeTrackingFieldEl) {
            gazeTrackingFieldEl.style.display = 'none';
          }
          if (outfitFieldEl) {
            outfitFieldEl.style.display = 'none';
          }
          return;
        }

        document.documentElement.classList.add('mode-desktop', 'is-desktop', 'panel-collapsed-root');
        document.body.classList.add('mode-desktop', 'is-desktop', 'panel-collapsed');

        if (windowLayerFieldEl) {
          windowLayerFieldEl.style.display = 'block';
        }
        if (gazeTrackingFieldEl) {
          gazeTrackingFieldEl.style.display = 'block';
        }
        if (outfitFieldEl) {
          outfitFieldEl.style.display = 'block';
        }
        if (petStageEl) {
          petStageEl.style.display = 'flex';
        }
        preloadDesktopAvatarLayers();

        var bubbleWrap = document.getElementById('desktopChatBubble');
        if (!bubbleWrap) {
          bubbleWrap = document.createElement('div');
          bubbleWrap.id = 'desktopChatBubble';
          bubbleWrap.className = 'desktop-chat-bubble no-drag';

          var children = Array.prototype.slice.call(document.body.children);
          for (var i = 0; i < children.length; i++) {
            var child = children[i];
            if (child.id === 'petStage' || child.id === 'ui-script' || child.tagName === 'SCRIPT') {
              continue;
            }
            bubbleWrap.appendChild(child);
          }
          document.body.insertBefore(bubbleWrap, petStageEl || null);
        }

        var collapseBtnEl = document.getElementById('collapseBubbleBtn');
        if (collapseBtnEl) {
          collapseBtnEl.onclick = function (e) {
            e.stopPropagation();
            setChatPanelCollapsed(true);
          };
        }

        if (window.electronPet && typeof window.electronPet.setExpanded === 'function') {
          window.electronPet.setExpanded(false);
        }
      }

      function bindDesktopStageEvents() {
        if (avatarComicBubbleEl) {
          avatarComicBubbleEl.addEventListener('mousedown', function (e) {
            e.stopPropagation();
          });
          avatarComicBubbleEl.addEventListener('wheel', function (e) {
            e.stopPropagation();
            scheduleComicBubbleAutoHide(12000);
          }, { passive: true });
          avatarComicBubbleEl.addEventListener('touchstart', function (e) {
            e.stopPropagation();
            scheduleComicBubbleAutoHide(12000);
          }, { passive: true });
          avatarComicBubbleEl.addEventListener('touchmove', function (e) {
            e.stopPropagation();
            scheduleComicBubbleAutoHide(12000);
          }, { passive: true });
          if (avatarComicBubbleContentEl) {
            avatarComicBubbleContentEl.addEventListener('scroll', function () {
              scheduleComicBubbleAutoHide(12000);
            }, { passive: true });
          }
          avatarComicBubbleEl.addEventListener('click', function (e) {
            e.stopPropagation();
            var clickedReaction = currentComicBubbleReaction;
            currentComicBubbleReaction = null;
            hideAvatarComicBubble(true);
            setChatPanelCollapsed(false);
            if (clickedReaction && typeof window.setPendingQuotedReaction === 'function') {
              window.setPendingQuotedReaction(clickedReaction);
            }
          });
        }

        if (windowLayerSelectEl) {
          windowLayerSelectEl.addEventListener('change', function () {
            applyWindowLayer(windowLayerSelectEl.value, true);
          });
        }

        if (gazeTrackingSelectEl) {
          gazeTrackingSelectEl.addEventListener('change', function () {
            applyGazeTrackingMode(gazeTrackingSelectEl.value, true);
          });
        }

        if (gazeRadiusInputEl) {
          gazeRadiusInputEl.addEventListener('input', function () {
            applyGazeRadius(gazeRadiusInputEl.value, true);
          });
        }

        if (outfitSelectEl) {
          outfitSelectEl.addEventListener('change', function () {
            applyOutfitSettings(outfitSelectEl.value, currentXmasMustache, true);
          });
        }

        if (xmasMustacheChkEl) {
          xmasMustacheChkEl.addEventListener('change', function () {
            applyOutfitSettings(currentOutfitMode, Boolean(xmasMustacheChkEl.checked), true);
          });
        }

        if (!petStageEl || !desktopModeActive) return;

        var dragState = {
          active: false,
          moved: false,
          startScreenX: 0,
          startScreenY: 0,
          lastScreenX: 0,
          lastScreenY: 0
        };

        var ctRafPending = false;
        var lastCtEvent = null;
        function flushClickThroughCheck() {
          ctRafPending = false;
          if (!lastCtEvent || dragState.active) return;
          var targetEl = lastCtEvent.target && lastCtEvent.target.nodeType === 1 ? lastCtEvent.target : null;
          var overStage = Boolean(targetEl && targetEl.closest && targetEl.closest('#petStage'));
          var bubbleVisible = !document.body.classList.contains('panel-collapsed') && !document.body.classList.contains('panel-closing');
          var overBubble = bubbleVisible && Boolean(targetEl && targetEl.closest && targetEl.closest('#desktopChatBubble'));
          var comicVisible = Boolean(avatarComicBubbleEl && avatarComicBubbleEl.classList.contains('show'));
          var overComicBubble = comicVisible && Boolean(targetEl && targetEl.closest && targetEl.closest('#avatarComicBubble'));
          syncElectronClickThrough(!(overStage || overBubble || overComicBubble));
        }

        if (supportsClickThrough) {
          syncElectronClickThrough(true);
          document.addEventListener('mouseleave', function () {
            lastCtEvent = null;
            if (!dragState.active) {
              syncElectronClickThrough(true);
            }
          });
        }

        petStageEl.addEventListener('mousedown', function (e) {
          if (e.button !== 0) return;
          syncElectronClickThrough(false);
          dragState.active = true;
          dragState.moved = false;
          dragState.startScreenX = e.screenX;
          dragState.startScreenY = e.screenY;
          dragState.lastScreenX = e.screenX;
          dragState.lastScreenY = e.screenY;
        });

        window.addEventListener('mousemove', function (e) {
          if (dragState.active) {
            if (supportsClickThrough) syncElectronClickThrough(false);
            var totalDx = e.screenX - dragState.startScreenX;
            var totalDy = e.screenY - dragState.startScreenY;
            if (!dragState.moved && (Math.abs(totalDx) > 4 || Math.abs(totalDy) > 4)) {
              dragState.moved = true;
            }
            if (dragState.moved) {
              var stepDx = e.screenX - dragState.lastScreenX;
              var stepDy = e.screenY - dragState.lastScreenY;
              dragState.lastScreenX = e.screenX;
              dragState.lastScreenY = e.screenY;
              if (window.electronPet && typeof window.electronPet.moveWindowBy === 'function') {
                window.electronPet.moveWindowBy(stepDx, stepDy);
              }
            }
            return;
          }
          if (supportsClickThrough) {
            lastCtEvent = e;
            if (!ctRafPending) {
              ctRafPending = true;
              window.requestAnimationFrame(flushClickThroughCheck);
            }
          }
        });

        window.addEventListener('mouseup', function (e) {
          if (!dragState.active) return;
          var wasMoved = dragState.moved;
          dragState.active = false;
          dragState.moved = false;
          if (!wasMoved && e.button === 0) {
            togglePetChatPanel();
          }
        });
      }

      function hasElectronWhatsApp() {
        return Boolean(
          isGenuineElectronClient() &&
          typeof window.electronPet.waConnect === 'function'
        );
      }

      function renderWaStatus(payload) {
        if (!waSettingsSectionEl || !payload) return;
        var status = payload.status || 'disconnected';
        if (waStatusBadgeEl) {
          waStatusBadgeEl.className = 'wa-status-badge';
          if (status === 'connected') {
            waStatusBadgeEl.classList.add('connected');
            waStatusBadgeEl.textContent = '已連線';
          } else if (status === 'qr') {
            waStatusBadgeEl.classList.add('qr');
            waStatusBadgeEl.textContent = '等待掃碼';
          } else if (status === 'connecting') {
            waStatusBadgeEl.textContent = '連線中...';
          } else {
            waStatusBadgeEl.textContent = '未連結';
          }
        }
        if (waStatusDetailEl) {
          if (status === 'connected') {
            waStatusDetailEl.textContent = '已連結 WhatsApp' + (payload.accountName ? '（' + payload.accountName + '）' : '') + '，有新私訊或群組 Tag / 回覆時會自動於桌寵氣泡提示。';
          } else if (status === 'qr') {
            waStatusDetailEl.textContent = '請用手機 WhatsApp「設定 > 已連結裝置」掃描下方 QR Code：';
          } else if (status === 'connecting') {
            waStatusDetailEl.textContent = '正在建立 WhatsApp 連線，請稍候...';
          } else {
            waStatusDetailEl.textContent = payload.error
              ? ('連線失敗：' + payload.error)
              : '點擊下方按鈕產生 QR Code，用手機 WhatsApp 掃描即可接收私訊與群組 Tag / 回覆提示。';
          }
        }
        if (waQrWrapEl && waQrImgEl) {
          if (status === 'qr' && payload.qrDataUrl) {
            waQrImgEl.src = payload.qrDataUrl;
            waQrWrapEl.style.display = 'flex';
          } else {
            waQrImgEl.removeAttribute('src');
            waQrWrapEl.style.display = 'none';
          }
        }
        if (waConnectBtnEl) {
          waConnectBtnEl.style.display = status === 'connected' ? 'none' : 'inline-flex';
          waConnectBtnEl.disabled = status === 'connecting';
          waConnectBtnEl.textContent = status === 'qr' ? '重新整理 QR' : '連結 WhatsApp';
        }
        if (waDisconnectBtnEl) {
          waDisconnectBtnEl.style.display = (status === 'connected' || status === 'qr' || status === 'connecting') ? 'inline-flex' : 'none';
        }
      }

      function formatWhatsAppAlertsText(alerts) {
        if (!Array.isArray(alerts) || alerts.length === 0) return '';
        if (alerts.length === 1) {
          var a = alerts[0];
          var sender = a.sender || '有人';
          var groupPart = a.group_name ? '喺「' + a.group_name + '」' : '喺群組';
          if (a.type === 'group_mention') {
            return '💬 WhatsApp：**' + sender + '** ' + groupPart + 'tag 咗你！';
          }
          if (a.type === 'group_reply') {
            return '💬 WhatsApp：**' + sender + '** ' + groupPart + '回覆咗你！';
          }
          return '💬 WhatsApp：**' + sender + '** 搵你！';
        }
        var seenSenders = [];
        for (var i = 0; i < alerts.length; i++) {
          var s = alerts[i] && alerts[i].sender ? alerts[i].sender : '有人';
          if (seenSenders.indexOf(s) < 0) seenSenders.push(s);
          if (seenSenders.length >= 2) break;
        }
        var whoText = seenSenders.map(function (name) { return '**' + name + '**'; }).join('、');
        return '💬 WhatsApp：' + whoText + ' 等搵你（共 ' + alerts.length + ' 則）！';
      }

      function initElectronWhatsAppUi() {
        if (!hasElectronWhatsApp() || !waSettingsSectionEl) return;
        waSettingsSectionEl.style.display = 'block';

        if (waConnectBtnEl) {
          waConnectBtnEl.onclick = function () {
            renderWaStatus({ status: 'connecting' });
            window.electronPet.waConnect();
          };
        }
        if (waDisconnectBtnEl) {
          waDisconnectBtnEl.onclick = function () {
            window.electronPet.waDisconnect();
          };
        }
        if (typeof window.electronPet.onWaStatus === 'function') {
          window.electronPet.onWaStatus(renderWaStatus);
        }
        if (typeof window.electronPet.onWaAlert === 'function') {
          window.electronPet.onWaAlert(function (alertItem) {
            if (!alertItem || !desktopModeActive) return;
            var msgText = formatWhatsAppAlertsText([alertItem]);
            if (!msgText) return;
            if (typeof setPetMood === 'function') setPetMood('caring');
            if (typeof triggerAvatarBounce === 'function') triggerAvatarBounce();
            if (isDesktopChatBubbleClosed()) {
              showAvatarComicBubble(msgText, null);
            }
          });
        }
        if (typeof window.electronPet.waGetStatus === 'function') {
          Promise.resolve(window.electronPet.waGetStatus()).then(renderWaStatus).catch(function () {});
        }
      }

      async function pollWhatsAppAlerts() {
        if (!desktopModeActive || isPollingWaAlerts || hasElectronWhatsApp()) return;
        if (!isDesktopChatBubbleClosed()) return;
        var cfg = typeof getConfig === 'function' ? getConfig() : null;
        if (!cfg || !cfg.token) return;

        isPollingWaAlerts = true;
        try {
          var res = await fetch('/v1/pet/whatsapp/alerts?uid=' + encodeURIComponent(cfg.uid), {
            headers: { 'Authorization': 'Bearer ' + cfg.token }
          });
          var data = await res.json();
          if (!data || !data.ok || !Array.isArray(data.alerts) || data.alerts.length === 0) return;

          var msgText = formatWhatsAppAlertsText(data.alerts);
          if (!msgText) return;

          if (typeof setPetMood === 'function') setPetMood('caring');
          if (typeof triggerAvatarBounce === 'function') triggerAvatarBounce();
          showAvatarComicBubble(msgText, null);

          var ackIds = data.alerts.map(function (item) { return item.id; }).filter(Boolean);
          await fetch('/v1/pet/whatsapp/alerts/ack', {
            method: 'POST',
            headers: {
              'Authorization': 'Bearer ' + cfg.token,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ uid: cfg.uid, ids: ackIds })
          });
        } catch (e) {} finally {
          isPollingWaAlerts = false;
        }
      }

      function hasElectronVision() {
        return Boolean(
          isGenuineElectronClient() &&
          typeof window.electronPet.captureScreenContext === 'function'
        );
      }

      function updateScreenAttachButtonUi() {
        if (!screenAttachBtnEl) return;
        var activeModel = (cachedVisionConfig && cachedVisionConfig.model) || 'qwen3.5:9b';
        screenAttachBtnEl.classList.toggle('active', screenAttachActive);
        var fullLabel = screenAttachBtnEl.querySelector('.qa-text-full');
        var compactLabel = screenAttachBtnEl.querySelector('.qa-text-compact');
        if (fullLabel) fullLabel.textContent = screenAttachActive ? ' 睇畫面中' : ' 睇畫面';
        if (compactLabel) compactLabel.textContent = screenAttachActive ? ' 畫面中' : ' 睇畫面';
        screenAttachBtnEl.title = screenAttachActive
          ? '已啟用：下一則訊息將附帶目前電腦畫面（點擊取消）'
          : '附帶目前電腦畫面（本機 Ollama ' + activeModel + ' 轉文字）';
      }

      function renderVisionStatus(st) {
        if (!visionStatusBadgeEl || !visionStatusDetailEl || !st) return;
        visionStatusBadgeEl.className = 'wa-status-badge';
        if (st.online && st.modelReady) {
          visionStatusBadgeEl.classList.add('connected');
          visionStatusBadgeEl.textContent = '已就緒';
          visionStatusDetailEl.textContent = 'Ollama 運行中，模型 ' + (st.model || 'qwen3.5:9b') + ' 可直接分析電腦畫面（原圖不出機）。';
        } else if (st.online && !st.modelReady) {
          visionStatusBadgeEl.classList.add('qr');
          visionStatusBadgeEl.textContent = '缺少模型';
          visionStatusDetailEl.textContent = 'Ollama 已啟動，但未偵測到「' + (st.model || 'qwen3.5:9b') + '」。請執行 ollama pull ' + (st.model || 'qwen3.5:9b') + '。';
        } else {
          visionStatusBadgeEl.textContent = '未連線';
          visionStatusDetailEl.textContent = '無法連線至 Ollama（' + (st.error || '請確認 Ollama 已啟動') + '）。';
        }
      }

      function updateCompanionModeVisibility(mode) {
        if (standardCompanionConfigWrapEl) {
          standardCompanionConfigWrapEl.style.display = mode === 'standard' ? 'block' : 'none';
        }
      }

      function applyVisionConfigToFields(cfg) {
        if (!cfg) return;
        cachedVisionConfig = cfg;
        updateScreenAttachButtonUi();
        var mode = cfg.companionMode === 'off' ? 'off' : (cfg.companionMode === 'standard' || cfg.proactiveEnabled ? 'standard' : 'off');
        if (visionCompanionModeSelectEl) visionCompanionModeSelectEl.value = mode;
        if (visionProactiveChkEl) visionProactiveChkEl.checked = mode !== 'off';
        updateCompanionModeVisibility(mode);
        if (visionOllamaUrlInputEl) visionOllamaUrlInputEl.value = cfg.ollamaUrl || 'http://127.0.0.1:11434';
        if (visionModelInputEl) visionModelInputEl.value = cfg.model || 'qwen3.5:9b';
        if (visionCloudFallbackChkEl) visionCloudFallbackChkEl.checked = Boolean(cfg.allowCloudFallback);
        if (visionCooldownInputEl) {
          visionCooldownInputEl.value = String(cfg.proactiveCooldownSec || 120);
        }
        if (visionSensitivitySelectEl) {
          visionSensitivitySelectEl.value = cfg.proactiveSensitivity || 'balanced';
        }
        if (visionResolutionSelectEl) {
          visionResolutionSelectEl.value = cfg.resolution || '1440p';
        }
        if (visionCropModeSelectEl) {
          visionCropModeSelectEl.value = cfg.cropMode || 'active_window';
        }
        if (visionReactionModelSelectEl) {
          visionReactionModelSelectEl.value = cfg.reactionModel || 'balanced';
        }
        if (visionHintsPathEl && cfg.appHintsFilePath) {
          visionHintsPathEl.textContent = '📄 ' + cfg.appHintsFilePath;
        }
        if (visionAppHintsInputEl && Array.isArray(cfg.appHints)) {
          try {
            visionAppHintsInputEl.value = JSON.stringify(cfg.appHints, null, 2);
            if (visionHintsStatusEl) {
              if (cfg.appHintsError) {
                visionHintsStatusEl.textContent = '⚠️ ' + cfg.appHintsError;
              } else {
                visionHintsStatusEl.textContent = '目前共 ' + cfg.appHints.length + ' 條規則（修改本機檔自動熱重載）';
              }
            }
          } catch (_e) {}
        }
      }

      function loadVisionConfigIntoUi() {
        if (!hasElectronVision() || typeof window.electronPet.getVisionConfig !== 'function') return;
        Promise.resolve(window.electronPet.getVisionConfig())
          .then(applyVisionConfigToFields)
          .catch(function () {});
      }

      function refreshVisionStatus() {
        if (!hasElectronVision() || typeof window.electronPet.checkVisionStatus !== 'function') return;
        if (visionStatusBadgeEl) {
          visionStatusBadgeEl.className = 'wa-status-badge';
          visionStatusBadgeEl.textContent = '檢查中...';
        }
        Promise.resolve(window.electronPet.checkVisionStatus())
          .then(renderVisionStatus)
          .catch(function () {});
      }

      function saveVisionConfigFromUi(opts) {
        if (!hasElectronVision() || typeof window.electronPet.saveVisionConfig !== 'function') return;
        var includeHints = Boolean(opts && opts.includeHints);
        var cooldownNum = visionCooldownInputEl ? Number(visionCooldownInputEl.value) : 120;
        var parsedAppHints = undefined;
        if (includeHints && visionAppHintsInputEl && visionAppHintsInputEl.value.trim()) {
          try {
            var candidateHints = JSON.parse(visionAppHintsInputEl.value);
            if (Array.isArray(candidateHints)) {
              parsedAppHints = candidateHints;
              if (visionHintsStatusEl) {
                visionHintsStatusEl.textContent = '✅ 已寫入本機檔（共 ' + candidateHints.length + ' 條規則）';
              }
            } else if (visionHintsStatusEl) {
              visionHintsStatusEl.textContent = '⚠️ 規則最外層必須是 JSON 陣列 [...]，未覆寫檔案';
              return;
            }
          } catch (parseErr) {
            if (visionHintsStatusEl) {
              visionHintsStatusEl.textContent = '⚠️ JSON 格式錯誤，未覆寫本機檔：' + (parseErr && parseErr.message ? parseErr.message : String(parseErr));
            }
            return;
          }
        }
        var chosenMode = visionCompanionModeSelectEl
          ? (visionCompanionModeSelectEl.value === 'standard' ? 'standard' : 'off')
          : (visionProactiveChkEl && visionProactiveChkEl.checked ? 'standard' : 'off');
        updateCompanionModeVisibility(chosenMode);
        var nextCfg = {
          ollamaUrl: visionOllamaUrlInputEl ? visionOllamaUrlInputEl.value.trim() : cachedVisionConfig.ollamaUrl,
          model: visionModelInputEl ? visionModelInputEl.value.trim() : cachedVisionConfig.model,
          resolution: visionResolutionSelectEl ? visionResolutionSelectEl.value : (cachedVisionConfig.resolution || '1440p'),
          cropMode: visionCropModeSelectEl ? visionCropModeSelectEl.value : (cachedVisionConfig.cropMode || 'active_window'),
          reactionModel: visionReactionModelSelectEl ? visionReactionModelSelectEl.value : (cachedVisionConfig.reactionModel || 'balanced'),
          allowCloudFallback: visionCloudFallbackChkEl ? Boolean(visionCloudFallbackChkEl.checked) : false,
          companionMode: chosenMode,
          proactiveEnabled: chosenMode !== 'off',
          proactiveCooldownSec: Number.isFinite(cooldownNum) ? cooldownNum : 120,
          proactiveSensitivity: visionSensitivitySelectEl ? visionSensitivitySelectEl.value : 'balanced'
        };
        if (includeHints && Array.isArray(parsedAppHints)) {
          nextCfg.appHints = parsedAppHints;
        }
        Promise.resolve(window.electronPet.saveVisionConfig(nextCfg))
          .then(function (saved) {
            if (saved) applyVisionConfigToFields(saved);
          })
          .catch(function () {});
      }

      var recentScreenMemoryLog = [];

      function buildScreenMemoryPayload(candidate) {
        var now = Date.now();
        // Keep last 30 minutes of local reaction memory
        recentScreenMemoryLog = recentScreenMemoryLog.filter(function (entry) {
          return now - entry.ts <= 30 * 60 * 1000;
        });

        var merged = [];
        if (Array.isArray(candidate.recent_memory)) {
          for (var i = 0; i < candidate.recent_memory.length; i++) {
            var obs = candidate.recent_memory[i];
            if (!obs || typeof obs !== 'object') continue;
            merged.push({
              age_sec: typeof obs.age_sec === 'number' ? Math.max(0, Math.round(obs.age_sec)) : 0,
              app_title: typeof obs.app_title === 'string' ? obs.app_title.slice(0, 100) : '',
              summary: typeof obs.summary === 'string' ? obs.summary.slice(0, 180) : '',
              keywords: Array.isArray(obs.keywords) ? obs.keywords.slice(0, 5) : []
            });
          }
        }
        for (var j = 0; j < recentScreenMemoryLog.length; j++) {
          var rec = recentScreenMemoryLog[j];
          merged.push({
            age_sec: Math.max(0, Math.round((now - rec.ts) / 1000)),
            app_title: rec.app_title,
            summary: rec.summary,
            keywords: rec.keywords || [],
            reply: rec.reply
          });
        }
        merged.sort(function (a, b) { return b.age_sec - a.age_sec; });
        return merged.slice(-6);
      }

      async function getPetStyleOverride() {
        if (!desktopModeActive || !window.electronPet || typeof window.electronPet.getPetStylePrompt !== 'function') {
          return undefined;
        }
        try {
          var res = await window.electronPet.getPetStylePrompt();
          if (res && res.ok && res.style && typeof res.style === 'object') {
            return res.style;
          }
        } catch (_e) {}
        return undefined;
      }

      function reportBubbleOutcome(candidate, outcome) {
        if (!candidate || typeof candidate !== 'object') return;
        if (!candidate.log_id && !candidate.frame_id) return;
        if (!window.electronPet || typeof window.electronPet.reportProactiveOutcome !== 'function') return;
        var out = outcome || {};
        try {
          Promise.resolve(
            window.electronPet.reportProactiveOutcome({
              log_id: candidate.log_id || '',
              frame_id: candidate.frame_id || '',
              status: out.status || 'skipped',
              reason: out.reason || '',
              reply: out.reply || '',
              model_used: out.model_used || '',
              latency_ms: typeof out.latency_ms === 'number' ? out.latency_ms : undefined,
              reaction_id: out.reaction_id || ''
            })
          ).catch(function () {});
        } catch (_e) {}
      }

      async function handleProactiveVisionCandidate(candidate, options) {
        var opts = options || {};
        var forceShow = Boolean(opts.force);
        if (!desktopModeActive || !candidate || !candidate.summary) return { shown: false };
        if ((!forceShow && !isDesktopChatBubbleClosed())) {
          reportBubbleOutcome(candidate, { status: 'skipped', reason: 'panel_open' });
          return { shown: false };
        }
        if (isReactingToScreen) {
          reportBubbleOutcome(candidate, { status: 'skipped', reason: 'busy' });
          return { shown: false };
        }
        // Client-side freshness guard: skip stale moments unless forced or urgent Bridge alert
        var capMs = Number(candidate.captured_at_ms) || 0;
        var liveAgeMs = capMs > 0 ? Math.max(0, Date.now() - capMs) : (Number(candidate.frame_age_ms) || 0);
        if (!forceShow && !candidate.bypass_cooldown && liveAgeMs > 12000) {
          reportBubbleOutcome(candidate, { status: 'skipped', reason: 'stale_client:' + liveAgeMs + 'ms' });
          return { shown: false, skippedStale: true };
        }
        var cfg = typeof getConfig === 'function' ? getConfig() : null;
        if (!cfg || !cfg.token) {
          reportBubbleOutcome(candidate, { status: 'error', reason: 'no_token' });
          return { shown: false, error: '未填入 BFF_ACCESS_TOKEN' };
        }

        isReactingToScreen = true;
        try {
          var styleOverride = await getPetStyleOverride();
          var chosenReactionModel = (cachedVisionConfig && cachedVisionConfig.reactionModel) || 'balanced';
          var reactPayload = {
            uid: cfg.uid,
            app_title: candidate.app_title || '',
            app_identity: candidate.app_identity || '',
            process_name: candidate.process_name || '',
            visible_evidence: Array.isArray(candidate.visible_evidence) ? candidate.visible_evidence.slice(0, 4) : undefined,
            summary: candidate.summary,
            keywords: Array.isArray(candidate.keywords) ? candidate.keywords.slice(0, 5) : undefined,
            continuity: typeof candidate.continuity === 'string' ? candidate.continuity : undefined,
            matched_keywords: Array.isArray(candidate.matched_keywords) ? candidate.matched_keywords.slice(0, 5) : undefined,
            returned_after_sec: typeof candidate.returned_after_sec === 'number' ? Math.max(0, Math.round(candidate.returned_after_sec)) : undefined,
            mood_hint: candidate.mood_hint || '',
            stay_sec: typeof candidate.stay_sec === 'number' ? Math.max(0, Math.round(candidate.stay_sec)) : undefined,
            recent_memory: buildScreenMemoryPayload(candidate),
            sensitivity: candidate.sensitivity || (cachedVisionConfig && cachedVisionConfig.proactiveSensitivity) || 'balanced',
            force: forceShow,
            style_override: styleOverride,
            reaction_model: chosenReactionModel === 'fast' ? 'fast' : 'balanced',
            scout_event: candidate.scout_event || '',
            frame_age_sec: liveAgeMs > 0 ? Math.round(liveAgeMs / 100) / 10 : undefined,
            trigger_source: candidate.source || 'standard',
            scene_type: typeof candidate.scene_type === 'string' && candidate.scene_type ? candidate.scene_type : undefined,
            ocr_excerpt: typeof candidate.ocr_excerpt === 'string' && candidate.ocr_excerpt ? candidate.ocr_excerpt.slice(0, 600) : undefined,
            state_delta: typeof candidate.state_delta === 'string' && candidate.state_delta ? candidate.state_delta.slice(0, 200) : undefined,
            game_scene_mode: typeof candidate.game_scene_mode === 'string' && candidate.game_scene_mode ? candidate.game_scene_mode : undefined,
            tension: typeof candidate.tension === 'string' && candidate.tension ? candidate.tension : undefined
          };
          var data;
          var useLocalReaction =
            chosenReactionModel === 'local' &&
            window.electronPet &&
            typeof window.electronPet.generateLocalScreenReaction === 'function';
          if (useLocalReaction) {
            data = await window.electronPet.generateLocalScreenReaction(reactPayload);
          } else {
            var res = await fetch('/v1/pet/screen-react', {
              method: 'POST',
              headers: {
                'Authorization': 'Bearer ' + cfg.token,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify(reactPayload)
            });
            data = await res.json();
          }
          if (data && data.ok && data.should_react && data.reply) {
            var reactionTs = Number(data.reaction_ts) || Date.now();
            var reactionId =
              (typeof data.reaction_id === 'string' && data.reaction_id.trim())
                ? data.reaction_id.trim()
                : ('rx_' + reactionTs + '_' + Math.random().toString(36).slice(2, 10));
            var reactionAppIdentity = String(candidate.app_identity || candidate.app_title || candidate.process_name || '電腦畫面').slice(0, 80);
            var reactionSummary = String(candidate.summary || '').slice(0, 220);

            if (useLocalReaction) {
              fetch('/v1/pet/reactions/log', {
                method: 'POST',
                headers: {
                  'Authorization': 'Bearer ' + cfg.token,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                  uid: cfg.uid,
                  id: reactionId,
                  ts: reactionTs,
                  source: 'local',
                  app_identity: reactionAppIdentity,
                  app_title: String(candidate.app_title || '').slice(0, 120),
                  process_name: String(candidate.process_name || '').slice(0, 64),
                  summary: reactionSummary,
                  visible_evidence: Array.isArray(candidate.visible_evidence) ? candidate.visible_evidence.slice(0, 4) : undefined,
                  keywords: Array.isArray(candidate.keywords) ? candidate.keywords.slice(0, 5) : undefined,
                  stay_sec: typeof candidate.stay_sec === 'number' ? candidate.stay_sec : undefined,
                  reply: String(data.reply || '').slice(0, 140),
                  emotion: data.emotion || 'caring',
                  sticker: (data.sticker && data.sticker.id) ? data.sticker.id : null,
                  scene_type: typeof candidate.scene_type === 'string' && candidate.scene_type ? candidate.scene_type : undefined,
                  assist_type: typeof data.assist_type === 'string' && data.assist_type ? data.assist_type : undefined,
                  game_scene_mode: typeof candidate.game_scene_mode === 'string' && candidate.game_scene_mode ? candidate.game_scene_mode : undefined,
                  tension: typeof candidate.tension === 'string' && candidate.tension ? candidate.tension : undefined
                })
              }).catch(function () {});
            }

            var bubbleReactionMeta = {
              id: reactionId,
              ts: reactionTs,
              source: useLocalReaction ? 'local' : 'cloud',
              app_identity: reactionAppIdentity,
              app_title: String(candidate.app_title || '').slice(0, 120),
              summary: reactionSummary,
              keywords: Array.isArray(candidate.keywords) ? candidate.keywords.slice(0, 5) : [],
              reply: String(data.reply || '').slice(0, 140),
              emotion: data.emotion || 'caring',
              sticker: data.sticker || null,
              scene_type: typeof candidate.scene_type === 'string' ? candidate.scene_type : '',
              assist_type: typeof data.assist_type === 'string' ? data.assist_type : 'none',
              quick_action: (data.quick_action && typeof data.quick_action === 'object') ? data.quick_action : null
            };

            if (typeof window.appendLiveReactionToChat === 'function') {
              window.appendLiveReactionToChat(bubbleReactionMeta);
            }

            recentScreenMemoryLog.push({
              ts: reactionTs,
              app_title: String(candidate.app_title || '').slice(0, 100),
              summary: String(candidate.summary || '').slice(0, 180),
              keywords: Array.isArray(candidate.keywords) ? candidate.keywords.slice(0, 5) : [],
              reply: String(data.reply || '').slice(0, 100)
            });
            if (recentScreenMemoryLog.length > 6) {
              recentScreenMemoryLog = recentScreenMemoryLog.slice(-6);
            }
            if (typeof setPetMood === 'function') {
              setPetMood(data.emotion || 'caring');
            } else {
              setDesktopMood(data.emotion || 'caring');
            }
            if (typeof triggerAvatarBounce === 'function') {
              triggerAvatarBounce();
            }
            var bubbleModelUsed = (data && data.model_used) ? String(data.model_used) : (useLocalReaction ? 'local' : '');
            var bubbleLatencyMs = (data && typeof data.latency_ms === 'number') ? data.latency_ms : undefined;
            if (forceShow) {
              var settingsModalEl = document.getElementById('settingsModal');
              if (settingsModalEl) settingsModalEl.classList.remove('open');
              setChatPanelCollapsed(true);
              setTimeout(function () {
                var forcedRes = showAvatarComicBubble(data.reply, data.sticker || null, 'screen-test:' + reactionTs, bubbleReactionMeta);
                if (forcedRes && forcedRes.shown) {
                  reportBubbleOutcome(candidate, {
                    status: 'shown',
                    reply: String(data.reply || ''),
                    model_used: bubbleModelUsed,
                    latency_ms: bubbleLatencyMs,
                    reaction_id: reactionId
                  });
                } else {
                  reportBubbleOutcome(candidate, {
                    status: 'skipped',
                    reason: (forcedRes && forcedRes.reason) || 'not_shown',
                    model_used: bubbleModelUsed,
                    latency_ms: bubbleLatencyMs,
                    reaction_id: reactionId
                  });
                }
              }, 240);
            } else if (isDesktopChatBubbleClosed()) {
              var showRes = showAvatarComicBubble(data.reply, data.sticker || null, 'screen:' + reactionTs, bubbleReactionMeta);
              if (showRes && showRes.shown) {
                reportBubbleOutcome(candidate, {
                  status: 'shown',
                  reply: String(data.reply || ''),
                  model_used: bubbleModelUsed,
                  latency_ms: bubbleLatencyMs,
                  reaction_id: reactionId
                });
              } else {
                reportBubbleOutcome(candidate, {
                  status: 'skipped',
                  reason: (showRes && showRes.reason) || 'not_shown',
                  model_used: bubbleModelUsed,
                  latency_ms: bubbleLatencyMs,
                  reaction_id: reactionId
                });
              }
            } else {
              reportBubbleOutcome(candidate, {
                status: 'skipped',
                reason: 'panel_open_after_ai',
                model_used: bubbleModelUsed,
                latency_ms: bubbleLatencyMs,
                reaction_id: reactionId
              });
            }
            return { shown: true, reply: data.reply, reaction_id: reactionId };
          }
          if (data && !data.ok) {
            reportBubbleOutcome(candidate, {
              status: 'error',
              reason: String(data.error || 'bff_error').slice(0, 120),
              model_used: data.model_used || '',
              latency_ms: typeof data.latency_ms === 'number' ? data.latency_ms : undefined
            });
            return { shown: false, error: data.error || 'bff_error' };
          }
          reportBubbleOutcome(candidate, {
            status: 'ai_quiet',
            reason: (data && data.filtered_reason) ? String(data.filtered_reason) : '',
            model_used: (data && data.model_used) ? String(data.model_used) : (useLocalReaction ? 'local' : ''),
            latency_ms: (data && typeof data.latency_ms === 'number') ? data.latency_ms : undefined
          });
          return { shown: false, skippedByAi: true };
        } catch (e) {
          var errMsg = e && e.message ? e.message : String(e);
          reportBubbleOutcome(candidate, { status: 'error', reason: errMsg.slice(0, 120) });
          return { shown: false, error: errMsg };
        } finally {
          isReactingToScreen = false;
        }
      }

      function initElectronVisionUi() {
        if (!desktopModeActive || !hasElectronVision()) return;
        if (screenAttachBtnEl) {
          screenAttachBtnEl.style.display = 'inline-flex';
          updateScreenAttachButtonUi();
          screenAttachBtnEl.onclick = function () {
            screenAttachActive = !screenAttachActive;
            updateScreenAttachButtonUi();
          };
        }
        if (visionSettingsSectionEl) {
          visionSettingsSectionEl.style.display = 'block';
          loadVisionConfigIntoUi();
        }
        if (typeof window.electronPet.onProactiveVisionCandidate === 'function') {
          window.electronPet.onProactiveVisionCandidate(function (candidate) {
            handleProactiveVisionCandidate(candidate);
          });
        }
        if (visionCompanionModeSelectEl) {
          visionCompanionModeSelectEl.onchange = function () {
            saveVisionConfigFromUi();
          };
        }
        if (typeof window.electronPet.onVisionConfigUpdated === 'function') {
          window.electronPet.onVisionConfigUpdated(function (cfg) {
            applyVisionConfigToFields(cfg);
          });
        }
        if (typeof window.electronPet.onGamePerfMode === 'function') {
          window.electronPet.onGamePerfMode(function (payload) {
            var active = Boolean(payload && payload.active);
            document.body.classList.toggle('game-perf-mode', active);
          });
        }
        if (
          typeof window.electronPet.onAtlasJob === 'function' &&
          typeof window.electronPet.completeAtlasJob === 'function'
        ) {
          window.electronPet.onAtlasJob(async function (job) {
            if (!desktopModeActive || !job || !job.job_id) return;
            var cfg = typeof getConfig === 'function' ? getConfig() : null;
            if (!cfg || !cfg.token) {
              window.electronPet.completeAtlasJob(job.job_id, { ok: false, error: '未填入 BFF_ACCESS_TOKEN' }).catch(function () {});
              return;
            }
            try {
              var endpoint = '';
              var payload = null;
              if (job.type === 'auto_calibrate') {
                endpoint = '/v1/pet/atlas/auto-calibrate';
                payload = {
                  game_name: job.game_name || job.game_id || '',
                  process_name: job.process_name || '',
                  image_base64: job.image_base64 || '',
                  image_mime: job.image_mime || 'image/jpeg'
                };
              } else if (job.type === 'auto_identify') {
                endpoint = '/v1/pet/atlas/identify';
                payload = {
                  game_name: job.game_name || job.game_id || '',
                  slot: job.slot || '',
                  crop_base64: job.crop_base64 || '',
                  context_base64: job.context_base64 || '',
                  ocr_hint: job.ocr_hint || '',
                  existing_names: Array.isArray(job.existing_names) ? job.existing_names : [],
                  skip_lore: Boolean(job.skip_lore),
                  force_refresh: Boolean(job.force_refresh)
                };
              } else if (job.type === 'auto_identify_batch') {
                endpoint = '/v1/pet/atlas/identify-batch';
                payload = {
                  game_name: job.game_name || job.game_id || '',
                  context_base64: job.context_base64 || '',
                  existing_names: Array.isArray(job.existing_names) ? job.existing_names : [],
                  crops: Array.isArray(job.crops) ? job.crops : [],
                  skip_lore: Boolean(job.skip_lore),
                  force_refresh: Boolean(job.force_refresh)
                };
              } else if (job.type === 'teacher_label') {
                endpoint = '/v1/pet/samples/teacher-label';
                payload = {
                  game_id: job.game_id || '',
                  game_name: job.game_name || job.game_id || '',
                  image_base64: job.image_base64 || '',
                  is_wow: Boolean(job.is_wow),
                  ground_truth_hints: job.ground_truth_hints || '',
                  student_draft: job.student_draft || '',
                  manual_hint: job.manual_hint || '',
                  thinking_level: job.thinking_level || 'MEDIUM'
                };
              } else {
                await window.electronPet.completeAtlasJob(job.job_id, { ok: false, error: '不支援的自動化任務類型' });
                return;
              }
              var res = await fetch(endpoint, {
                method: 'POST',
                headers: {
                  'Authorization': 'Bearer ' + cfg.token,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
              });
              var data = await res.json().catch(function () {
                return { ok: false, error: 'HTTP ' + res.status };
              });
              await window.electronPet.completeAtlasJob(job.job_id, data);
            } catch (err) {
              var errMsg = err && err.message ? err.message : String(err);
              window.electronPet.completeAtlasJob(job.job_id, { ok: false, error: errMsg }).catch(function () {});
            }
          });
        }
        if (visionRefreshBtnEl) {
          visionRefreshBtnEl.onclick = function () {
            saveVisionConfigFromUi();
            setTimeout(refreshVisionStatus, 80);
          };
        }
        if (visionResolutionSelectEl) {
          visionResolutionSelectEl.onchange = function () {
            saveVisionConfigFromUi();
          };
        }
        if (visionCropModeSelectEl) {
          visionCropModeSelectEl.onchange = function () {
            saveVisionConfigFromUi();
          };
        }
        if (visionOpenHintsBtnEl) {
          visionOpenHintsBtnEl.onclick = function () {
            if (!window.electronPet || typeof window.electronPet.openVisionHintsFile !== 'function') return;
            Promise.resolve(window.electronPet.openVisionHintsFile())
              .then(function (res) {
                if (!visionHintsStatusEl) return;
                if (res && res.ok) {
                  visionHintsStatusEl.textContent = (res.created ? '✅ 已自動建立並開啟本機規則檔' : '📂 已開啟本機規則檔（改完儲存即自動熱重載）');
                } else {
                  visionHintsStatusEl.textContent = '⚠️ 開啟失敗：' + ((res && res.error) || '未知錯誤');
                }
              })
              .catch(function (err) {
                if (visionHintsStatusEl) {
                  visionHintsStatusEl.textContent = '⚠️ 開啟失敗：' + (err && err.message ? err.message : String(err));
                }
              });
          };
        }
        if (visionOpenVlmPromptsBtnEl) {
          visionOpenVlmPromptsBtnEl.onclick = function () {
            if (!window.electronPet || typeof window.electronPet.openVlmPromptsFile !== 'function') return;
            Promise.resolve(window.electronPet.openVlmPromptsFile())
              .then(function (res) {
                if (!visionHintsStatusEl) return;
                if (res && res.ok) {
                  visionHintsStatusEl.textContent = (res.created ? '✅ 已自動建立並開啟 VLM 摘要提示詞檔' : '📂 已開啟 VLM 摘要提示詞檔（改完儲存即熱重載）');
                } else {
                  visionHintsStatusEl.textContent = '⚠️ 開啟失敗：' + ((res && res.error) || '未知錯誤');
                }
              })
              .catch(function (err) {
                if (visionHintsStatusEl) {
                  visionHintsStatusEl.textContent = '⚠️ 開啟失敗：' + (err && err.message ? err.message : String(err));
                }
              });
          };
        }
        if (visionOpenPetStyleBtnEl) {
          visionOpenPetStyleBtnEl.onclick = function () {
            if (!window.electronPet || typeof window.electronPet.openPetStyleFile !== 'function') return;
            Promise.resolve(window.electronPet.openPetStyleFile())
              .then(function (res) {
                if (!visionHintsStatusEl) return;
                if (res && res.ok) {
                  visionHintsStatusEl.textContent = (res.created ? '✅ 已自動建立並開啟桌寵廣東話風格檔' : '📂 已開啟桌寵廣東話風格檔（免部署即刻生效）');
                } else {
                  visionHintsStatusEl.textContent = '⚠️ 開啟失敗：' + ((res && res.error) || '未知錯誤');
                }
              })
              .catch(function (err) {
                if (visionHintsStatusEl) {
                  visionHintsStatusEl.textContent = '⚠️ 開啟失敗：' + (err && err.message ? err.message : String(err));
                }
              });
          };
        }
        if (visionReloadHintsBtnEl) {
          visionReloadHintsBtnEl.onclick = function () {
            if (!window.electronPet || typeof window.electronPet.reloadVisionHintsFile !== 'function') return;
            Promise.resolve(window.electronPet.reloadVisionHintsFile())
              .then(function (cfg) {
                if (cfg) {
                  applyVisionConfigToFields(cfg);
                  if (visionHintsStatusEl && !cfg.appHintsError) {
                    visionHintsStatusEl.textContent = '🔄 已從本機檔重新載入 ' + ((cfg.appHints && cfg.appHints.length) || 0) + ' 條規則';
                  }
                }
              })
              .catch(function () {});
          };
        }
        if (visionSaveHintsBtnEl) {
          visionSaveHintsBtnEl.onclick = function () {
            saveVisionConfigFromUi({ includeHints: true });
          };
        }
        if (visionDebugBtnEl) {
          visionDebugBtnEl.onclick = function () {
            if (window.electronPet && typeof window.electronPet.openExternal === 'function') {
              window.electronPet.openExternal('http://127.0.0.1:8766/debug');
            } else {
              window.open('http://127.0.0.1:8766/debug', '_blank');
            }
          };
        }
        if (visionTestBtnEl) {
          visionTestBtnEl.onclick = function () {
            saveVisionConfigFromUi();
            visionTestBtnEl.disabled = true;
            if (visionStatusDetailEl) {
              var activeTestModel = (visionModelInputEl && visionModelInputEl.value.trim()) || (cachedVisionConfig && cachedVisionConfig.model) || 'qwen3.5:9b';
              visionStatusDetailEl.textContent = '正在擷取畫面並交由本機 ' + activeTestModel + ' 分析中...';
            }
            Promise.resolve(window.electronPet.captureScreenContext({
              mode: 'local_vlm',
              userPrompt: '請簡短摘要目前螢幕畫面內容'
            }))
              .then(function (res) {
                if (!visionStatusDetailEl) return;
                if (res && res.ok) {
                  visionStatusDetailEl.textContent = '✅ 成功（' + (res.elapsed_ms || 0) + 'ms）：' + (res.summary || '已擷取畫面');
                } else {
                  visionStatusDetailEl.textContent = '⚠️ ' + ((res && (res.reason || res.error)) || '測試失敗');
                }
              })
              .catch(function (err) {
                if (visionStatusDetailEl) {
                  visionStatusDetailEl.textContent = '⚠️ 測試失敗：' + (err && err.message ? err.message : String(err));
                }
              })
              .finally(function () {
                visionTestBtnEl.disabled = false;
              });
          };
        }
        if (visionProactiveTestBtnEl && typeof window.electronPet.testProactiveVision === 'function') {
          visionProactiveTestBtnEl.onclick = async function () {
            saveVisionConfigFromUi();
            visionProactiveTestBtnEl.disabled = true;
            if (visionStatusDetailEl) {
              visionStatusDetailEl.textContent = '正在擷取畫面並生成主動反應氣泡...';
            }
            try {
              var candidate = await window.electronPet.testProactiveVision();
              if (!candidate || !candidate.ok) {
                if (visionStatusDetailEl) {
                  visionStatusDetailEl.textContent = '⚠️ ' + ((candidate && (candidate.reason || candidate.error)) || '無法分析畫面');
                }
                return;
              }
              var outcome = await handleProactiveVisionCandidate(candidate, { force: true });
              if (visionStatusDetailEl) {
                if (outcome && outcome.shown) {
                  visionStatusDetailEl.textContent = '✅ 已彈出主動氣泡：「' + outcome.reply + '」';
                } else {
                  visionStatusDetailEl.textContent = '⚠️ ' + ((outcome && outcome.error) || 'Gemini 暫時選擇略過反應');
                }
              }
            } catch (err) {
              if (visionStatusDetailEl) {
                visionStatusDetailEl.textContent = '⚠️ 測試失敗：' + (err && err.message ? err.message : String(err));
              }
            } finally {
              visionProactiveTestBtnEl.disabled = false;
            }
          };
        }
      }

      async function prepareScreenContext(userText, onCapturing) {
        if (!desktopModeActive || !hasElectronVision()) {
          return { attach: false };
        }
        var trimmed = typeof userText === 'string' ? userText.trim() : '';
        var autoTriggered = Boolean(trimmed && SCREEN_INTENT_PATTERN.test(trimmed));
        if (!screenAttachActive && !autoTriggered) {
          return { attach: false };
        }
        screenAttachActive = false;
        updateScreenAttachButtonUi();

        var mode = (cachedVisionConfig && cachedVisionConfig.allowCloudFallback && CLOUD_DETAIL_PATTERN.test(trimmed))
          ? 'cloud_vision'
          : 'local_vlm';

        if (typeof onCapturing === 'function') {
          onCapturing(mode);
        }

        try {
          var res = await window.electronPet.captureScreenContext({
            mode: mode,
            userPrompt: trimmed
          });
          return { attach: true, result: res };
        } catch (err) {
          return {
            attach: true,
            result: { ok: false, error: err && err.message ? err.message : String(err) }
          };
        }
      }

      function hasElectronActions() {
        if (!DESKTOP_CONTROL_FEATURE_ENABLED) return false;
        return Boolean(
          isGenuineElectronClient() &&
          typeof window.electronPet.executeDesktopActions === 'function'
        );
      }

      function canExecuteDesktopActions() {
        return Boolean(isGenuineElectronClient() && desktopModeActive && hasElectronActions() && cachedActionsConfig && cachedActionsConfig.enabled);
      }

      function canExecuteDesktopGui() {
        return Boolean(canExecuteDesktopActions() && cachedActionsConfig && cachedActionsConfig.guiEnabled);
      }

      function renderActionsConfig(cfg) {
        if (!cfg) return;
        cachedActionsConfig = cfg;
        if (actionsEnabledChkEl) {
          actionsEnabledChkEl.checked = Boolean(cfg.enabled);
        }
        if (actionsGuiEnabledChkEl) {
          actionsGuiEnabledChkEl.checked = Boolean(cfg.guiEnabled);
          actionsGuiEnabledChkEl.disabled = !cfg.enabled;
        }
        if (actionsWorkspaceInputEl) {
          actionsWorkspaceInputEl.value = cfg.workspaceDir || '';
        }
        if (actionsStatusBadgeEl) {
          actionsStatusBadgeEl.className = 'wa-status-badge';
          if (cfg.enabled && cfg.guiEnabled) {
            actionsStatusBadgeEl.classList.add('connected');
            actionsStatusBadgeEl.textContent = '已授權 + GUI';
          } else if (cfg.enabled) {
            actionsStatusBadgeEl.classList.add('connected');
            actionsStatusBadgeEl.textContent = '已授權';
          } else {
            actionsStatusBadgeEl.textContent = '已關閉';
          }
        }
      }

      function loadActionsConfigIntoUi() {
        if (!hasElectronActions() || typeof window.electronPet.getActionsConfig !== 'function') return;
        Promise.resolve(window.electronPet.getActionsConfig())
          .then(renderActionsConfig)
          .catch(function () {});
      }

      function saveActionsConfigFromUi() {
        if (!hasElectronActions() || typeof window.electronPet.saveActionsConfig !== 'function') return;
        var nextCfg = {
          enabled: actionsEnabledChkEl ? Boolean(actionsEnabledChkEl.checked) : false,
          guiEnabled: actionsGuiEnabledChkEl ? Boolean(actionsGuiEnabledChkEl.checked) : false,
          workspaceDir: actionsWorkspaceInputEl ? actionsWorkspaceInputEl.value.trim() : cachedActionsConfig.workspaceDir
        };
        Promise.resolve(window.electronPet.saveActionsConfig(nextCfg))
          .then(renderActionsConfig)
          .catch(function () {});
      }

      function initElectronActionsUi() {
        if (actionsSettingsSectionEl) {
          actionsSettingsSectionEl.style.display = 'none';
        }
        if (!DESKTOP_CONTROL_FEATURE_ENABLED || !desktopModeActive || !hasElectronActions()) return;
        if (actionsSettingsSectionEl) {
          actionsSettingsSectionEl.style.display = 'block';
          loadActionsConfigIntoUi();
        }
        if (actionsEnabledChkEl && actionsGuiEnabledChkEl) {
          actionsEnabledChkEl.addEventListener('change', function () {
            actionsGuiEnabledChkEl.disabled = !actionsEnabledChkEl.checked;
            if (!actionsEnabledChkEl.checked) {
              actionsGuiEnabledChkEl.checked = false;
            }
          });
        }
        if (typeof window.electronPet.onActionProgress === 'function') {
          window.electronPet.onActionProgress(function (payload) {
            if (typeof activeActionProgressHandler === 'function') {
              activeActionProgressHandler(payload);
            }
          });
        }
      }

      async function executePendingActions(actions, onProgress) {
        if (!hasElectronActions()) return [];
        activeActionProgressHandler = onProgress || null;
        try {
          return await window.electronPet.executeDesktopActions(actions || []);
        } finally {
          activeActionProgressHandler = null;
        }
      }

      function onSettingsOpened(cfg) {
        var layer = (cfg && cfg.windowLayer) || getWindowLayerSetting();
        if (windowLayerSelectEl) {
          windowLayerSelectEl.value = layer;
        }
        updateWindowLayerHint(layer);
        if (gazeTrackingSelectEl) {
          gazeTrackingSelectEl.value = currentGazeTrackingMode;
        }
        updateGazeTrackingHint(currentGazeTrackingMode);
        syncGazeRadiusUi();
        syncOutfitUi();
        if (desktopModeActive && window.electronPet && typeof window.electronPet.getSettings === 'function') {
          Promise.resolve(window.electronPet.getSettings()).then(function (s) {
            if (!s) return;
            if (typeof s.gazeRadius === 'number') {
              applyGazeRadius(s.gazeRadius, false);
            }
            if (s.gazeTrackingMode) {
              applyGazeTrackingMode(s.gazeTrackingMode, false);
            }
            if (s.outfitMode || typeof s.xmasMustache === 'boolean') {
              applyOutfitSettings(s.outfitMode || currentOutfitMode, s.xmasMustache, false);
            }
          }).catch(function () {});
        }
        if (hasElectronWhatsApp() && typeof window.electronPet.waGetStatus === 'function') {
          Promise.resolve(window.electronPet.waGetStatus()).then(renderWaStatus).catch(function () {});
        }
        if (hasElectronVision()) {
          loadVisionConfigIntoUi();
          refreshVisionStatus();
        }
        if (hasElectronActions()) {
          loadActionsConfigIntoUi();
        }
      }

      function onSettingsSaved() {
        if (windowLayerSelectEl) {
          applyWindowLayer(windowLayerSelectEl.value, true);
        }
        if (gazeRadiusInputEl) {
          applyGazeRadius(gazeRadiusInputEl.value, false);
        }
        if (gazeTrackingSelectEl) {
          applyGazeTrackingMode(gazeTrackingSelectEl.value, true);
        }
        if (outfitSelectEl) {
          applyOutfitSettings(
            outfitSelectEl.value,
            xmasMustacheChkEl ? Boolean(xmasMustacheChkEl.checked) : currentXmasMustache,
            true
          );
        }
        saveVisionConfigFromUi();
        saveActionsConfigFromUi();
      }

      function notifyBotMessage(text, stickerObj, dedupId) {
        if (!desktopModeActive) return;
        if (text) {
          triggerLive2dSpeak(text);
        }
        if (!isDesktopChatBubbleClosed()) return;
        showAvatarComicBubble(text, stickerObj, dedupId);
      }

      function applyElectronDisplaySettings(settings) {
        if (!desktopModeActive || !settings || typeof settings !== 'object') return;
        var avatarScale = Number(settings.avatarScale) || 1;
        var bubbleScale = Number(settings.bubbleScale) || 1;
        var root = document.documentElement;

        root.style.setProperty('--pet-avatar-scale', String(avatarScale));
        root.style.setProperty('--desktop-chat-bubble-scale', String(bubbleScale));

        var styleEl = document.getElementById('electron-pet-custom-scale');
        if (!styleEl) {
          styleEl = document.createElement('style');
          styleEl.id = 'electron-pet-custom-scale';
          document.head.appendChild(styleEl);
        }

        var stageWidth = Math.round(180 * avatarScale);
        var stageHeight = Math.round(200 * avatarScale);
        var bubbleRight = Math.max(10, Math.round(10 + stageWidth - 15));

        styleEl.textContent = [
          ':root {',
          '  --pet-avatar-scale: ' + avatarScale + ';',
          '  --desktop-chat-bubble-scale: ' + bubbleScale + ';',
          '}',
          '#petStage, body.mode-desktop #petStage, .pet-stage {',
          '  width: ' + stageWidth + 'px !important;',
          '  height: ' + stageHeight + 'px !important;',
          '  min-width: ' + stageWidth + 'px !important;',
          '  min-height: ' + stageHeight + 'px !important;',
          '  max-width: ' + stageWidth + 'px !important;',
          '  max-height: ' + stageHeight + 'px !important;',
          '  right: 10px !important;',
          '  bottom: 10px !important;',
          '  transform-origin: center bottom !important;',
          '}',
          '#petStageAvatarWrap, .pet-stage-avatar-wrap {',
          '  width: 100% !important;',
          '  height: 100% !important;',
          '  max-width: 100% !important;',
          '  max-height: 100% !important;',
          '  display: flex !important;',
          '  align-items: center !important;',
          '  justify-content: center !important;',
          '}',
          '#petAvatarImg, .pet-avatar-img {',
          '  width: 100% !important;',
          '  height: 100% !important;',
          '  max-width: 100% !important;',
          '  max-height: 100% !important;',
          '  object-fit: contain !important;',
          '}',
          'body.mode-desktop .desktop-chat-bubble .avatar, .pet-info .avatar, #petEmoji {',
          '  width: calc(34px * ' + avatarScale + ') !important;',
          '  height: calc(34px * ' + avatarScale + ') !important;',
          '  font-size: calc(18px * ' + avatarScale + ') !important;',
          '}',
          '#desktopChatBubble, .desktop-chat-bubble, [data-desktop-chat-bubble] {',
          '  zoom: ' + bubbleScale + ' !important;',
          '  right: calc(' + bubbleRight + 'px / ' + bubbleScale + ') !important;',
          '  transform-origin: bottom right !important;',
          '}'
        ].join('\n');

        if (petStageEl) {
          petStageEl.style.setProperty('width', stageWidth + 'px', 'important');
          petStageEl.style.setProperty('height', stageHeight + 'px', 'important');
          petStageEl.style.setProperty('min-width', stageWidth + 'px', 'important');
          petStageEl.style.setProperty('min-height', stageHeight + 'px', 'important');
          petStageEl.style.setProperty('max-width', stageWidth + 'px', 'important');
          petStageEl.style.setProperty('max-height', stageHeight + 'px', 'important');
        }

        if (petAvatarImgEl) {
          petAvatarImgEl.style.setProperty('width', '100%', 'important');
          petAvatarImgEl.style.setProperty('height', '100%', 'important');
          petAvatarImgEl.style.setProperty('object-fit', 'contain', 'important');
        }

        var desktopChatBubble = document.getElementById('desktopChatBubble');
        if (desktopChatBubble) {
          desktopChatBubble.style.setProperty('zoom', String(bubbleScale), 'important');
          desktopChatBubble.style.setProperty('right', (bubbleRight / bubbleScale) + 'px', 'important');
        }

        if (settings.windowLayer) {
          var savedLocal = null;
          try {
            savedLocal = localStorage.getItem(WINDOW_LAYER_STORAGE_KEY);
          } catch (e) {}
          if (!savedLocal) {
            applyWindowLayer(settings.windowLayer, false);
          }
        }

        if (typeof settings.gazeRadius === 'number') {
          applyGazeRadius(settings.gazeRadius, false);
        }
        if (settings.gazeTrackingMode) {
          applyGazeTrackingMode(settings.gazeTrackingMode, false);
        }
        if (settings.outfitMode || typeof settings.xmasMustache === 'boolean') {
          applyOutfitSettings(settings.outfitMode || currentOutfitMode, settings.xmasMustache, false);
        }

        window.dispatchEvent(new CustomEvent('electron-pet-settings', { detail: settings }));
      }

      function bindDesktopExternalLinks() {
        if (!desktopModeActive || !window.electronPet || typeof window.electronPet.openExternal !== 'function') return;
        document.addEventListener('click', function (e) {
          var target = e.target && e.target.closest ? e.target.closest('a[href]') : null;
          if (!target) return;
          var href = target.getAttribute('href') || '';
          if (!/^https?:\/\//i.test(href)) return;
          try {
            var parsed = new URL(href, window.location.href);
            if (parsed.origin !== window.location.origin || target.getAttribute('target') === '_blank') {
              e.preventDefault();
              window.electronPet.openExternal(parsed.toString());
            }
          } catch (err) {}
        });
      }

      function initElectronDesktopChannels() {
        if (!desktopModeActive || typeof window === 'undefined' || !window.electronPet) return;
        if (typeof window.electronPet.onTogglePanel === 'function') {
          window.electronPet.onTogglePanel(function () {
            togglePetChatPanel();
          });
        }
        if (typeof window.electronPet.onDisplaySettings === 'function') {
          window.electronPet.onDisplaySettings(function (settings) {
            applyElectronDisplaySettings(settings);
          });
        }
      }

      function init() {
        if (!isGenuineElectronClient()) {
          return;
        }
        initDesktopBubbleLayout();
        applyWindowLayer(getWindowLayerSetting(), false);
        applyGazeRadius(getGazeRadiusSetting(), false);
        applyGazeTrackingMode(getGazeTrackingModeSetting(), false);
        applyOutfitSettings(getOutfitModeSetting(), getXmasMustacheSetting(), false);
        bindDesktopStageEvents();
        bindDesktopExternalLinks();
        initElectronDesktopChannels();
        initElectronWhatsAppUi();
        initElectronVisionUi();
        initElectronActionsUi();
        initLive2dAvatar();
      }

      var adapter = {
        isDesktop: function () { return desktopModeActive; },
        init: init,
        getWindowLayerSetting: getWindowLayerSetting,
        applyWindowLayer: applyWindowLayer,
        getGazeTrackingModeSetting: getGazeTrackingModeSetting,
        applyGazeTrackingMode: applyGazeTrackingMode,
        getGazeRadiusSetting: getGazeRadiusSetting,
        applyGazeRadius: applyGazeRadius,
        applyOutfitSettings: applyOutfitSettings,
        setMood: setDesktopMood,
        notifyBotMessage: notifyBotMessage,
        showComicBubble: showAvatarComicBubble,
        hideComicBubble: hideAvatarComicBubble,
        toggleChatPanel: togglePetChatPanel,
        isChatPanelClosed: isDesktopChatBubbleClosed,
        onSettingsOpened: onSettingsOpened,
        onSettingsSaved: onSettingsSaved,
        prepareScreenContext: prepareScreenContext,
        getPetStyleOverride: getPetStyleOverride,
        canExecuteDesktopActions: canExecuteDesktopActions,
        canExecuteDesktopGui: canExecuteDesktopGui,
        executePendingActions: executePendingActions
      };

      window.DesktopAdapter = adapter;
      window.applyWindowLayer = applyWindowLayer;
      window.getWindowLayerSetting = getWindowLayerSetting;
      window.showAvatarComicBubble = showAvatarComicBubble;
      window.hideAvatarComicBubble = hideAvatarComicBubble;
      window.togglePetChatPanel = togglePetChatPanel;
      window.petStageElement = petStageEl;
    })();
