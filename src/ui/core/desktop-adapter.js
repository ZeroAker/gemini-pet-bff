/* [DESKTOP-ADAPTER-ONLY] Do not modify during standard Web Self-Upgrade */
// 桌面端適配層首檔：查詢共用 DOM 錨點、常數與跨切片狀態，初始化內部命名空間 window.__petDaInternal。
// 依賴順序：所有 desktop-adapter-*.js 之前；不可直接被 Web 端呼叫外部化內部狀態。
(function () {
  // ==================== [DESKTOP_ADAPTER] ====================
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
  var desktopDisplaySettingsEntryEl = document.getElementById('desktopDisplaySettingsEntry');
  var openDesktopDisplaySettingsBtnEl = document.getElementById('openDesktopDisplaySettingsBtn');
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
  var DESKTOP_CONTROL_FEATURE_ENABLED = false;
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
  var supportsClickThrough = Boolean(
    typeof window !== 'undefined' &&
    window.electronPet &&
    typeof window.electronPet.setIgnoreMouseEvents === 'function'
  );

  function toUint8Array(value) {
    if (!value) return null;
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    return null;
  }

  window.__petDaInternal = {
    constants: {
      WINDOW_LAYER_STORAGE_KEY: WINDOW_LAYER_STORAGE_KEY,
      GAZE_TRACKING_STORAGE_KEY: GAZE_TRACKING_STORAGE_KEY,
      GAZE_RADIUS_STORAGE_KEY: GAZE_RADIUS_STORAGE_KEY,
      OUTFIT_STORAGE_KEY: OUTFIT_STORAGE_KEY,
      XMAS_MUSTACHE_STORAGE_KEY: XMAS_MUSTACHE_STORAGE_KEY,
      SCREEN_INTENT_PATTERN: SCREEN_INTENT_PATTERN,
      CLOUD_DETAIL_PATTERN: CLOUD_DETAIL_PATTERN
    },
    el: {
      petStageEl: petStageEl,
      petLive2dCanvasEl: petLive2dCanvasEl,
      petAvatarImgEl: petAvatarImgEl,
      petBreatheEl: petBreatheEl,
      petReactEl: petReactEl,
      avatarComicBubbleEl: avatarComicBubbleEl,
      avatarComicBubbleContentEl: avatarComicBubbleContentEl,
      windowLayerFieldEl: windowLayerFieldEl,
      windowLayerSelectEl: windowLayerSelectEl,
      windowLayerHintEl: windowLayerHintEl,
      desktopDisplaySettingsEntryEl: desktopDisplaySettingsEntryEl,
      openDesktopDisplaySettingsBtnEl: openDesktopDisplaySettingsBtnEl,
      waSettingsSectionEl: waSettingsSectionEl,
      waStatusBadgeEl: waStatusBadgeEl,
      waStatusDetailEl: waStatusDetailEl,
      waQrWrapEl: waQrWrapEl,
      waQrImgEl: waQrImgEl,
      waConnectBtnEl: waConnectBtnEl,
      waDisconnectBtnEl: waDisconnectBtnEl,
      screenAttachBtnEl: screenAttachBtnEl,
      visionSettingsSectionEl: visionSettingsSectionEl,
      visionStatusBadgeEl: visionStatusBadgeEl,
      visionStatusDetailEl: visionStatusDetailEl,
      visionOllamaUrlInputEl: visionOllamaUrlInputEl,
      visionModelInputEl: visionModelInputEl,
      visionCloudFallbackChkEl: visionCloudFallbackChkEl,
      visionProactiveChkEl: visionProactiveChkEl,
      visionCompanionModeSelectEl: visionCompanionModeSelectEl,
      standardCompanionConfigWrapEl: standardCompanionConfigWrapEl,
      visionCooldownInputEl: visionCooldownInputEl,
      visionSensitivitySelectEl: visionSensitivitySelectEl,
      visionResolutionSelectEl: visionResolutionSelectEl,
      visionCropModeSelectEl: visionCropModeSelectEl,
      visionReactionModelSelectEl: visionReactionModelSelectEl,
      visionAppHintsInputEl: visionAppHintsInputEl,
      visionHintsPathEl: visionHintsPathEl,
      visionHintsStatusEl: visionHintsStatusEl,
      visionOpenHintsBtnEl: visionOpenHintsBtnEl,
      visionOpenVlmPromptsBtnEl: visionOpenVlmPromptsBtnEl,
      visionOpenPetStyleBtnEl: visionOpenPetStyleBtnEl,
      visionReloadHintsBtnEl: visionReloadHintsBtnEl,
      visionSaveHintsBtnEl: visionSaveHintsBtnEl,
      visionDebugBtnEl: visionDebugBtnEl,
      visionRefreshBtnEl: visionRefreshBtnEl,
      visionTestBtnEl: visionTestBtnEl,
      visionProactiveTestBtnEl: visionProactiveTestBtnEl,
      actionsSettingsSectionEl: actionsSettingsSectionEl,
      actionsStatusBadgeEl: actionsStatusBadgeEl,
      actionsEnabledChkEl: actionsEnabledChkEl,
      actionsGuiEnabledChkEl: actionsGuiEnabledChkEl,
      actionsWorkspaceInputEl: actionsWorkspaceInputEl
    },
    state: {
      currentDesktopAvatarMood: 'idle',
      currentGazeTrackingMode: 'global',
      currentGazeRadius: 220,
      currentOutfitMode: 'default',
      currentXmasMustache: true,
      live2dPlayer: null,
      live2dActive: false,
      live2dPoseKey: 'idle',
      screenAttachActive: screenAttachActive,
      cachedVisionConfig: cachedVisionConfig,
      recentScreenMemoryLog: []
    },
    DESKTOP_CONTROL_FEATURE_ENABLED: DESKTOP_CONTROL_FEATURE_ENABLED,
    desktopModeActive: desktopModeActive,
    supportsClickThrough: supportsClickThrough,
    isGenuineElectronClient: isGenuineElectronClient,
    toUint8Array: toUint8Array
  };
})();
