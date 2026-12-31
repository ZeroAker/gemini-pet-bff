/* [DESKTOP-ADAPTER-ONLY] Do not modify during standard Web Self-Upgrade */
// 桌面端本機操作設定／IPC、設定開關鉤子、顯示縮放 CSS、外部連結與 DesktopAdapter 公開匯出。
// 依賴順序：desktop-adapter 模組最後一支（位於所有 desktop-adapter-*.js 之後、core-config.js 之前）。
(function () {
  var da = window.__petDaInternal;
  var activeActionProgressHandler = null;
  var cachedActionsConfig = {
    enabled: false,
    guiEnabled: false,
    workspaceDir: ''
  };

  function hasElectronActions() {
    if (!da.DESKTOP_CONTROL_FEATURE_ENABLED) return false;
    return Boolean(
      da.isGenuineElectronClient() &&
      typeof window.electronPet.executeDesktopActions === 'function'
    );
  }

  function canExecuteDesktopActions() {
    return Boolean(da.isGenuineElectronClient() && da.desktopModeActive && hasElectronActions() && cachedActionsConfig && cachedActionsConfig.enabled);
  }

  function canExecuteDesktopGui() {
    return Boolean(canExecuteDesktopActions() && cachedActionsConfig && cachedActionsConfig.guiEnabled);
  }

  function renderActionsConfig(cfg) {
    if (!cfg) return;
    cachedActionsConfig = cfg;
    if (da.el.actionsEnabledChkEl) {
      da.el.actionsEnabledChkEl.checked = Boolean(cfg.enabled);
    }
    if (da.el.actionsGuiEnabledChkEl) {
      da.el.actionsGuiEnabledChkEl.checked = Boolean(cfg.guiEnabled);
      da.el.actionsGuiEnabledChkEl.disabled = !cfg.enabled;
    }
    if (da.el.actionsWorkspaceInputEl) {
      da.el.actionsWorkspaceInputEl.value = cfg.workspaceDir || '';
    }
    if (da.el.actionsStatusBadgeEl) {
      da.el.actionsStatusBadgeEl.className = 'wa-status-badge';
      if (cfg.enabled && cfg.guiEnabled) {
        da.el.actionsStatusBadgeEl.classList.add('connected');
        da.el.actionsStatusBadgeEl.textContent = '已授權 + GUI';
      } else if (cfg.enabled) {
        da.el.actionsStatusBadgeEl.classList.add('connected');
        da.el.actionsStatusBadgeEl.textContent = '已授權';
      } else {
        da.el.actionsStatusBadgeEl.textContent = '已關閉';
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
      enabled: da.el.actionsEnabledChkEl ? Boolean(da.el.actionsEnabledChkEl.checked) : false,
      guiEnabled: da.el.actionsGuiEnabledChkEl ? Boolean(da.el.actionsGuiEnabledChkEl.checked) : false,
      workspaceDir: da.el.actionsWorkspaceInputEl ? da.el.actionsWorkspaceInputEl.value.trim() : cachedActionsConfig.workspaceDir
    };
    Promise.resolve(window.electronPet.saveActionsConfig(nextCfg))
      .then(renderActionsConfig)
      .catch(function () {});
  }

  function initElectronActionsUi() {
    if (da.el.actionsSettingsSectionEl) {
      da.el.actionsSettingsSectionEl.style.display = 'none';
    }
    if (!da.DESKTOP_CONTROL_FEATURE_ENABLED || !da.desktopModeActive || !hasElectronActions()) return;
    if (da.el.actionsSettingsSectionEl) {
      da.el.actionsSettingsSectionEl.style.display = 'block';
      loadActionsConfigIntoUi();
    }
    if (da.el.actionsEnabledChkEl && da.el.actionsGuiEnabledChkEl) {
      da.el.actionsEnabledChkEl.addEventListener('change', function () {
        da.el.actionsGuiEnabledChkEl.disabled = !da.el.actionsEnabledChkEl.checked;
        if (!da.el.actionsEnabledChkEl.checked) {
          da.el.actionsGuiEnabledChkEl.checked = false;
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
    var layer = (cfg && cfg.windowLayer) || da.getWindowLayerSetting();
    if (da.el.windowLayerSelectEl) {
      da.el.windowLayerSelectEl.value = layer;
    }
    da.updateWindowLayerHint(layer);
    if (da.el.desktopDisplaySettingsEntryEl) {
      da.el.desktopDisplaySettingsEntryEl.style.display = da.hasElectronDisplaySettings() ? 'block' : 'none';
    }
    if (da.desktopModeActive && window.electronPet && typeof window.electronPet.getSettings === 'function') {
      Promise.resolve(window.electronPet.getSettings()).then(function (s) {
        if (!s) return;
        if (typeof s.gazeRadius === 'number') {
          da.applyGazeRadius(s.gazeRadius, false);
        }
        if (s.gazeTrackingMode) {
          da.applyGazeTrackingMode(s.gazeTrackingMode, false);
        }
        if (s.outfitMode || typeof s.xmasMustache === 'boolean') {
          da.applyOutfitSettings(s.outfitMode || da.state.currentOutfitMode, s.xmasMustache, false);
        }
      }).catch(function () {});
    }
    if (da.hasElectronWhatsApp() && typeof window.electronPet.waGetStatus === 'function') {
      Promise.resolve(window.electronPet.waGetStatus()).then(da.renderWaStatus).catch(function () {});
    }
    if (da.hasElectronVision()) {
      da.loadVisionConfigIntoUi();
      da.refreshVisionStatus();
    }
    if (hasElectronActions()) {
      loadActionsConfigIntoUi();
    }
  }

  function onSettingsSaved() {
    if (da.el.windowLayerSelectEl) {
      da.applyWindowLayer(da.el.windowLayerSelectEl.value, true);
    }
    da.saveVisionConfigFromUi();
    saveActionsConfigFromUi();
  }

  function notifyBotMessage(text, stickerObj, dedupId) {
    if (!da.desktopModeActive) return;
    if (text) {
      da.triggerLive2dSpeak(text);
    }
    if (!da.isDesktopChatBubbleClosed()) return;
    da.showAvatarComicBubble(text, stickerObj, dedupId);
  }

  function applyElectronDisplaySettings(settings) {
    if (!da.desktopModeActive || !settings || typeof settings !== 'object') return;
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

    if (da.el.petStageEl) {
      da.el.petStageEl.style.setProperty('width', stageWidth + 'px', 'important');
      da.el.petStageEl.style.setProperty('height', stageHeight + 'px', 'important');
      da.el.petStageEl.style.setProperty('min-width', stageWidth + 'px', 'important');
      da.el.petStageEl.style.setProperty('min-height', stageHeight + 'px', 'important');
      da.el.petStageEl.style.setProperty('max-width', stageWidth + 'px', 'important');
      da.el.petStageEl.style.setProperty('max-height', stageHeight + 'px', 'important');
    }

    if (da.el.petAvatarImgEl) {
      da.el.petAvatarImgEl.style.setProperty('width', '100%', 'important');
      da.el.petAvatarImgEl.style.setProperty('height', '100%', 'important');
      da.el.petAvatarImgEl.style.setProperty('object-fit', 'contain', 'important');
    }

    var desktopChatBubble = document.getElementById('desktopChatBubble');
    if (desktopChatBubble) {
      desktopChatBubble.style.setProperty('zoom', String(bubbleScale), 'important');
      desktopChatBubble.style.setProperty('right', (bubbleRight / bubbleScale) + 'px', 'important');
    }

    if (settings.windowLayer) {
      var savedLocal = null;
      try {
        savedLocal = localStorage.getItem(da.constants.WINDOW_LAYER_STORAGE_KEY);
      } catch (e) {}
      if (!savedLocal) {
        da.applyWindowLayer(settings.windowLayer, false);
      }
    }

    if (typeof settings.gazeRadius === 'number') {
      da.applyGazeRadius(settings.gazeRadius, false);
    }
    if (settings.gazeTrackingMode) {
      da.applyGazeTrackingMode(settings.gazeTrackingMode, false);
    }
    if (settings.outfitMode || typeof settings.xmasMustache === 'boolean') {
      da.applyOutfitSettings(settings.outfitMode || da.state.currentOutfitMode, settings.xmasMustache, false);
    }

    window.dispatchEvent(new CustomEvent('electron-pet-settings', { detail: settings }));
  }

  function bindDesktopExternalLinks() {
    if (!da.desktopModeActive || !window.electronPet || typeof window.electronPet.openExternal !== 'function') return;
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
    if (!da.desktopModeActive || typeof window === 'undefined' || !window.electronPet) return;
    if (typeof window.electronPet.onTogglePanel === 'function') {
      window.electronPet.onTogglePanel(function () {
        da.togglePetChatPanel();
      });
    }
    if (typeof window.electronPet.onDisplaySettings === 'function') {
      window.electronPet.onDisplaySettings(function (settings) {
        applyElectronDisplaySettings(settings);
      });
    }
  }

  function init() {
    if (!da.isGenuineElectronClient()) {
      return;
    }
    da.initDesktopBubbleLayout();
    da.applyWindowLayer(da.getWindowLayerSetting(), false);
    da.applyGazeRadius(da.getGazeRadiusSetting(), false);
    da.applyGazeTrackingMode(da.getGazeTrackingModeSetting(), false);
    da.applyOutfitSettings(da.getOutfitModeSetting(), da.getXmasMustacheSetting(), false);
    da.bindDesktopStageEvents();
    bindDesktopExternalLinks();
    initElectronDesktopChannels();
    da.initElectronWhatsAppUi();
    da.initElectronVisionUi();
    initElectronActionsUi();
    da.initLive2dAvatar();
  }

  var adapter = {
    isDesktop: function () { return da.desktopModeActive; },
    init: init,
    getWindowLayerSetting: da.getWindowLayerSetting,
    applyWindowLayer: da.applyWindowLayer,
    getGazeTrackingModeSetting: da.getGazeTrackingModeSetting,
    applyGazeTrackingMode: da.applyGazeTrackingMode,
    getGazeRadiusSetting: da.getGazeRadiusSetting,
    applyGazeRadius: da.applyGazeRadius,
    applyOutfitSettings: da.applyOutfitSettings,
    setMood: da.setDesktopMood,
    notifyBotMessage: notifyBotMessage,
    showComicBubble: da.showAvatarComicBubble,
    hideComicBubble: da.hideAvatarComicBubble,
    toggleChatPanel: da.togglePetChatPanel,
    isChatPanelClosed: da.isDesktopChatBubbleClosed,
    onSettingsOpened: onSettingsOpened,
    onSettingsSaved: onSettingsSaved,
    prepareScreenContext: da.prepareScreenContext,
    getPetStyleOverride: da.getPetStyleOverride,
    canExecuteDesktopActions: canExecuteDesktopActions,
    canExecuteDesktopGui: canExecuteDesktopGui,
    executePendingActions: executePendingActions
  };

  window.DesktopAdapter = adapter;
  window.applyWindowLayer = da.applyWindowLayer;
  window.getWindowLayerSetting = da.getWindowLayerSetting;
  window.showAvatarComicBubble = da.showAvatarComicBubble;
  window.hideAvatarComicBubble = da.hideAvatarComicBubble;
  window.togglePetChatPanel = da.togglePetChatPanel;
  window.petStageElement = da.el.petStageEl;
})();
