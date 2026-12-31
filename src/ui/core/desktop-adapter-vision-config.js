/* [DESKTOP-ADAPTER-ONLY] Do not modify during standard Web Self-Upgrade */
// 畫面感知能力偵測、睇畫面按鈕與設定欄位同步、30 分鐘視覺記憶與主動結果回報。
// 依賴順序：desktop-adapter-whatsapp.js 之後。
(function () {
  var da = window.__petDaInternal;

  function hasElectronVision() {
    return Boolean(
      da.isGenuineElectronClient() &&
      typeof window.electronPet.captureScreenContext === 'function'
    );
  }

  function updateScreenAttachButtonUi() {
    if (!da.el.screenAttachBtnEl) return;
    var activeModel = (da.state.cachedVisionConfig && da.state.cachedVisionConfig.model) || 'qwen3.5:9b';
    da.el.screenAttachBtnEl.classList.toggle('active', da.state.screenAttachActive);
    var fullLabel = da.el.screenAttachBtnEl.querySelector('.qa-text-full');
    var compactLabel = da.el.screenAttachBtnEl.querySelector('.qa-text-compact');
    if (fullLabel) fullLabel.textContent = da.state.screenAttachActive ? ' 睇畫面中' : ' 睇畫面';
    if (compactLabel) compactLabel.textContent = da.state.screenAttachActive ? ' 畫面中' : ' 睇畫面';
    da.el.screenAttachBtnEl.title = da.state.screenAttachActive
      ? '已啟用：下一則訊息將附帶目前電腦畫面（點擊取消）'
      : '附帶目前電腦畫面（本機 Ollama ' + activeModel + ' 轉文字）';
  }

  function renderVisionStatus(st) {
    if (!da.el.visionStatusBadgeEl || !da.el.visionStatusDetailEl || !st) return;
    da.el.visionStatusBadgeEl.className = 'wa-status-badge';
    if (st.online && st.modelReady) {
      da.el.visionStatusBadgeEl.classList.add('connected');
      da.el.visionStatusBadgeEl.textContent = '已就緒';
      da.el.visionStatusDetailEl.textContent = 'Ollama 運行中，模型 ' + (st.model || 'qwen3.5:9b') + ' 可直接分析電腦畫面（原圖不出機）。';
    } else if (st.online && !st.modelReady) {
      da.el.visionStatusBadgeEl.classList.add('qr');
      da.el.visionStatusBadgeEl.textContent = '缺少模型';
      da.el.visionStatusDetailEl.textContent = 'Ollama 已啟動，但未偵測到「' + (st.model || 'qwen3.5:9b') + '」。請執行 ollama pull ' + (st.model || 'qwen3.5:9b') + '。';
    } else {
      da.el.visionStatusBadgeEl.textContent = '未連線';
      da.el.visionStatusDetailEl.textContent = '無法連線至 Ollama（' + (st.error || '請確認 Ollama 已啟動') + '）。';
    }
  }

  function updateCompanionModeVisibility(mode) {
    if (da.el.standardCompanionConfigWrapEl) {
      da.el.standardCompanionConfigWrapEl.style.display = mode === 'standard' ? 'block' : 'none';
    }
  }

  function applyVisionConfigToFields(cfg) {
    if (!cfg) return;
    da.state.cachedVisionConfig = cfg;
    da.updateScreenAttachButtonUi();
    var mode = cfg.companionMode === 'off' ? 'off' : (cfg.companionMode === 'standard' || cfg.proactiveEnabled ? 'standard' : 'off');
    if (da.el.visionCompanionModeSelectEl) da.el.visionCompanionModeSelectEl.value = mode;
    if (da.el.visionProactiveChkEl) da.el.visionProactiveChkEl.checked = mode !== 'off';
    updateCompanionModeVisibility(mode);
    if (da.el.visionOllamaUrlInputEl) da.el.visionOllamaUrlInputEl.value = cfg.ollamaUrl || 'http://127.0.0.1:11434';
    if (da.el.visionModelInputEl) da.el.visionModelInputEl.value = cfg.model || 'qwen3.5:9b';
    if (da.el.visionCloudFallbackChkEl) da.el.visionCloudFallbackChkEl.checked = Boolean(cfg.allowCloudFallback);
    if (da.el.visionCooldownInputEl) {
      da.el.visionCooldownInputEl.value = String(cfg.proactiveCooldownSec || 120);
    }
    if (da.el.visionSensitivitySelectEl) {
      da.el.visionSensitivitySelectEl.value = cfg.proactiveSensitivity || 'balanced';
    }
    if (da.el.visionResolutionSelectEl) {
      da.el.visionResolutionSelectEl.value = cfg.resolution || '1440p';
    }
    if (da.el.visionCropModeSelectEl) {
      da.el.visionCropModeSelectEl.value = cfg.cropMode || 'active_window';
    }
    if (da.el.visionReactionModelSelectEl) {
      da.el.visionReactionModelSelectEl.value = cfg.reactionModel || 'balanced';
    }
    if (da.el.visionHintsPathEl && cfg.appHintsFilePath) {
      da.el.visionHintsPathEl.textContent = '📄 ' + cfg.appHintsFilePath;
    }
    if (da.el.visionAppHintsInputEl && Array.isArray(cfg.appHints)) {
      try {
        da.el.visionAppHintsInputEl.value = JSON.stringify(cfg.appHints, null, 2);
        if (da.el.visionHintsStatusEl) {
          if (cfg.appHintsError) {
            da.el.visionHintsStatusEl.textContent = '⚠️ ' + cfg.appHintsError;
          } else {
            da.el.visionHintsStatusEl.textContent = '目前共 ' + cfg.appHints.length + ' 條規則（修改本機檔自動熱重載）';
          }
        }
      } catch (_e) {}
    }
  }

  function loadVisionConfigIntoUi() {
    if (!da.hasElectronVision() || typeof window.electronPet.getVisionConfig !== 'function') return;
    Promise.resolve(window.electronPet.getVisionConfig())
      .then(da.applyVisionConfigToFields)
      .catch(function () {});
  }

  function refreshVisionStatus() {
    if (!da.hasElectronVision() || typeof window.electronPet.checkVisionStatus !== 'function') return;
    if (da.el.visionStatusBadgeEl) {
      da.el.visionStatusBadgeEl.className = 'wa-status-badge';
      da.el.visionStatusBadgeEl.textContent = '檢查中...';
    }
    Promise.resolve(window.electronPet.checkVisionStatus())
      .then(renderVisionStatus)
      .catch(function () {});
  }

  function saveVisionConfigFromUi(opts) {
    if (!da.hasElectronVision() || typeof window.electronPet.saveVisionConfig !== 'function') return;
    var includeHints = Boolean(opts && opts.includeHints);
    var cooldownNum = da.el.visionCooldownInputEl ? Number(da.el.visionCooldownInputEl.value) : 120;
    var parsedAppHints = undefined;
    if (includeHints && da.el.visionAppHintsInputEl && da.el.visionAppHintsInputEl.value.trim()) {
      try {
        var candidateHints = JSON.parse(da.el.visionAppHintsInputEl.value);
        if (Array.isArray(candidateHints)) {
          parsedAppHints = candidateHints;
          if (da.el.visionHintsStatusEl) {
            da.el.visionHintsStatusEl.textContent = '✅ 已寫入本機檔（共 ' + candidateHints.length + ' 條規則）';
          }
        } else if (da.el.visionHintsStatusEl) {
          da.el.visionHintsStatusEl.textContent = '⚠️ 規則最外層必須是 JSON 陣列 [...]，未覆寫檔案';
          return;
        }
      } catch (parseErr) {
        if (da.el.visionHintsStatusEl) {
          da.el.visionHintsStatusEl.textContent = '⚠️ JSON 格式錯誤，未覆寫本機檔：' + (parseErr && parseErr.message ? parseErr.message : String(parseErr));
        }
        return;
      }
    }
    var chosenMode = da.el.visionCompanionModeSelectEl
      ? (da.el.visionCompanionModeSelectEl.value === 'standard' ? 'standard' : 'off')
      : (da.el.visionProactiveChkEl && da.el.visionProactiveChkEl.checked ? 'standard' : 'off');
    updateCompanionModeVisibility(chosenMode);
    var nextCfg = {
      ollamaUrl: da.el.visionOllamaUrlInputEl ? da.el.visionOllamaUrlInputEl.value.trim() : da.state.cachedVisionConfig.ollamaUrl,
      model: da.el.visionModelInputEl ? da.el.visionModelInputEl.value.trim() : da.state.cachedVisionConfig.model,
      resolution: da.el.visionResolutionSelectEl ? da.el.visionResolutionSelectEl.value : (da.state.cachedVisionConfig.resolution || '1440p'),
      cropMode: da.el.visionCropModeSelectEl ? da.el.visionCropModeSelectEl.value : (da.state.cachedVisionConfig.cropMode || 'active_window'),
      reactionModel: da.el.visionReactionModelSelectEl ? da.el.visionReactionModelSelectEl.value : (da.state.cachedVisionConfig.reactionModel || 'balanced'),
      allowCloudFallback: da.el.visionCloudFallbackChkEl ? Boolean(da.el.visionCloudFallbackChkEl.checked) : false,
      companionMode: chosenMode,
      proactiveEnabled: chosenMode !== 'off',
      proactiveCooldownSec: Number.isFinite(cooldownNum) ? cooldownNum : 120,
      proactiveSensitivity: da.el.visionSensitivitySelectEl ? da.el.visionSensitivitySelectEl.value : 'balanced'
    };
    if (includeHints && Array.isArray(parsedAppHints)) {
      nextCfg.appHints = parsedAppHints;
    }
    Promise.resolve(window.electronPet.saveVisionConfig(nextCfg))
      .then(function (saved) {
        if (saved) da.applyVisionConfigToFields(saved);
      })
      .catch(function () {});
  }

  da.state.recentScreenMemoryLog = [];

  function buildScreenMemoryPayload(candidate) {
    var now = Date.now();
    // Keep last 30 minutes of local reaction memory
    da.state.recentScreenMemoryLog = da.state.recentScreenMemoryLog.filter(function (entry) {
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
    for (var j = 0; j < da.state.recentScreenMemoryLog.length; j++) {
      var rec = da.state.recentScreenMemoryLog[j];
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
    if (!da.desktopModeActive || !window.electronPet || typeof window.electronPet.getPetStylePrompt !== 'function') {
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


  da.hasElectronVision = hasElectronVision;
  da.updateScreenAttachButtonUi = updateScreenAttachButtonUi;
  da.applyVisionConfigToFields = applyVisionConfigToFields;
  da.loadVisionConfigIntoUi = loadVisionConfigIntoUi;
  da.refreshVisionStatus = refreshVisionStatus;
  da.saveVisionConfigFromUi = saveVisionConfigFromUi;
  da.buildScreenMemoryPayload = buildScreenMemoryPayload;
  da.getPetStyleOverride = getPetStyleOverride;
  da.reportBubbleOutcome = reportBubbleOutcome;
})();
