/* [DESKTOP-ADAPTER-ONLY] Do not modify during standard Web Self-Upgrade */
// 視線追蹤、聖誕裝扮、顯示設定持久化與視窗層級（永遠置頂／一般）設定。
// 依賴順序：desktop-adapter-live2d.js 之後；提供 windowLayer 與 outfit/gaze 同步方法。
(function () {
  var da = window.__petDaInternal;

  function normalizeGazeTrackingMode(mode) {
    var val = String(mode || '').toLowerCase().trim();
    if (val === 'hover' || val === 'off') return val;
    return 'global';
  }

  function getGazeTrackingModeSetting() {
    try {
      var saved = localStorage.getItem(da.constants.GAZE_TRACKING_STORAGE_KEY);
      if (!saved) return 'global';
      return normalizeGazeTrackingMode(saved);
    } catch (e) {
      return 'global';
    }
  }

  function normalizeGazeRadius(radius) {
    var num = Number(radius);
    if (!Number.isFinite(num)) return 220;
    return Math.round(Math.min(500, Math.max(100, num)) / 10) * 10;
  }

  function getGazeRadiusSetting() {
    try {
      var saved = localStorage.getItem(da.constants.GAZE_RADIUS_STORAGE_KEY);
      if (!saved) return 220;
      return normalizeGazeRadius(saved);
    } catch (e) {
      return 220;
    }
  }

  function normalizeOutfitMode(mode) {
    return String(mode || '').toLowerCase().trim() === 'xmas' ? 'xmas' : 'default';
  }

  function getOutfitModeSetting() {
    try {
      return normalizeOutfitMode(localStorage.getItem(da.constants.OUTFIT_STORAGE_KEY));
    } catch (e) {
      return 'default';
    }
  }

  function getXmasMustacheSetting() {
    try {
      var saved = localStorage.getItem(da.constants.XMAS_MUSTACHE_STORAGE_KEY);
      if (saved === null) return true;
      return saved !== 'false' && saved !== '0';
    } catch (e) {
      return true;
    }
  }

  function syncLive2dOutfitParams() {
    if (!da.state.live2dActive || !da.state.live2dPlayer || typeof da.state.live2dPlayer.setParameter !== 'function') return;
    var isXmas = da.state.currentOutfitMode === 'xmas';
    var showMustache = isXmas && da.state.currentXmasMustache;
    try {
      da.state.live2dPlayer.setParameter('ParamOutfitXmas', isXmas ? 1 : 0);
      da.state.live2dPlayer.setParameter('ParamXmasMustache', showMustache ? 1 : 0);
    } catch (e) {}
  }

  function hasElectronDisplaySettings() {
    return Boolean(
      da.isGenuineElectronClient() &&
      window.electronPet &&
      typeof window.electronPet.openSettings === 'function'
    );
  }

  function persistDisplaySettingsToElectron(patch) {
    if (!da.desktopModeActive || !window.electronPet || typeof window.electronPet.saveSettings !== 'function') return;
    Promise.resolve(
      typeof window.electronPet.getSettings === 'function'
        ? window.electronPet.getSettings()
        : {}
    ).then(function (cur) {
      var base = cur && typeof cur === 'object' ? cur : {};
      return window.electronPet.saveSettings({
        avatarScale: Number(base.avatarScale) || 1,
        bubbleScale: Number(base.bubbleScale) || 1,
        gazeTrackingMode: patch.gazeTrackingMode !== undefined ? patch.gazeTrackingMode : da.state.currentGazeTrackingMode,
        gazeRadius: patch.gazeRadius !== undefined ? patch.gazeRadius : da.state.currentGazeRadius,
        outfitMode: patch.outfitMode !== undefined ? patch.outfitMode : da.state.currentOutfitMode,
        xmasMustache: patch.xmasMustache !== undefined ? patch.xmasMustache : da.state.currentXmasMustache
      });
    }).catch(function () {});
  }

  function applyOutfitSettings(outfitMode, mustacheEnabled, shouldPersistToElectron) {
    da.state.currentOutfitMode = normalizeOutfitMode(outfitMode);
    if (typeof mustacheEnabled === 'boolean') {
      da.state.currentXmasMustache = mustacheEnabled;
    }
    try {
      localStorage.setItem(da.constants.OUTFIT_STORAGE_KEY, da.state.currentOutfitMode);
      localStorage.setItem(da.constants.XMAS_MUSTACHE_STORAGE_KEY, da.state.currentXmasMustache ? 'true' : 'false');
    } catch (e) {}
    da.syncLive2dOutfitParams();
    if (shouldPersistToElectron) {
      persistDisplaySettingsToElectron({
        outfitMode: da.state.currentOutfitMode,
        xmasMustache: da.state.currentXmasMustache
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
    da.state.currentGazeRadius = r;
    try {
      localStorage.setItem(da.constants.GAZE_RADIUS_STORAGE_KEY, String(r));
    } catch (e) {}
    if (shouldPersistToElectron) {
      persistGazeSettingsToElectron(da.state.currentGazeTrackingMode, r);
    }
    return r;
  }

  function applyGazeTrackingMode(mode, shouldPersistToElectron) {
    var m = normalizeGazeTrackingMode(mode);
    da.state.currentGazeTrackingMode = m;
    try {
      localStorage.setItem(da.constants.GAZE_TRACKING_STORAGE_KEY, m);
    } catch (e) {}
    if (m === 'off' && da.state.live2dActive && da.state.live2dPlayer && typeof da.state.live2dPlayer.lookAt === 'function') {
      if (da.state.currentDesktopAvatarMood !== 'sleepy' && da.state.live2dPoseKey !== 'sleepy_rub_eye') {
        try { da.state.live2dPlayer.lookAt(0, 0); } catch (e) {}
      }
    }
    if (shouldPersistToElectron) {
      persistGazeSettingsToElectron(m, da.state.currentGazeRadius);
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
      var saved = localStorage.getItem(da.constants.WINDOW_LAYER_STORAGE_KEY);
      if (!saved) return 'top';
      return normalizeWindowLayer(saved);
    } catch (e) {
      return 'top';
    }
  }

  function updateWindowLayerHint(layer) {
    if (!da.el.windowLayerHintEl) return;
    var normalized = normalizeWindowLayer(layer);
    if (normalized === 'top') {
      da.el.windowLayerHintEl.textContent = '目前為「永遠置頂」：桌寵容器與漫畫氣泡保持最高層級 (z-index: 99999)，並通知桌面外殼置頂 (screen-saver / floating)。';
    } else {
      da.el.windowLayerHintEl.textContent = '目前為「一般層級」：桌寵依一般視窗順序顯示，不強制覆蓋其他應用程式視窗。';
    }
  }

  function applyWindowLayer(layer, shouldPersist) {
    var normalized = normalizeWindowLayer(layer);
    var isTop = normalized === 'top';
    var electronLevel = isTop ? 'screen-saver' : 'normal';

    if (shouldPersist !== false) {
      try {
        localStorage.setItem(da.constants.WINDOW_LAYER_STORAGE_KEY, normalized);
      } catch (e) {}
    }

    if (da.el.windowLayerSelectEl && da.el.windowLayerSelectEl.value !== normalized) {
      da.el.windowLayerSelectEl.value = normalized;
    }
    da.updateWindowLayerHint(normalized);

    if (!da.desktopModeActive) {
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

    if (da.el.petStageEl) {
      da.el.petStageEl.style.zIndex = isTop ? '99999' : '120';
    }
    if (da.el.avatarComicBubbleEl) {
      da.el.avatarComicBubbleEl.style.zIndex = isTop ? '99999' : '145';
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


  da.getGazeTrackingModeSetting = getGazeTrackingModeSetting;
  da.getGazeRadiusSetting = getGazeRadiusSetting;
  da.getOutfitModeSetting = getOutfitModeSetting;
  da.getXmasMustacheSetting = getXmasMustacheSetting;
  da.syncLive2dOutfitParams = syncLive2dOutfitParams;
  da.hasElectronDisplaySettings = hasElectronDisplaySettings;
  da.applyOutfitSettings = applyOutfitSettings;
  da.applyGazeRadius = applyGazeRadius;
  da.applyGazeTrackingMode = applyGazeTrackingMode;
  da.getWindowLayerSetting = getWindowLayerSetting;
  da.updateWindowLayerHint = updateWindowLayerHint;
  da.applyWindowLayer = applyWindowLayer;
})();
