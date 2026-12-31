// 雲端模型槽位設定（讀取／儲存／探測／重設）、設定視窗開關與全域 Modal Esc／Tab 鍵盤控管。
// 依賴順序：core-chat-render.js 之後；提供 openSettings 與設定儲存／清空畫面事件。
    // ==================== [CLOUD_MODEL_CONFIG] ====================
    var MODEL_SLOT_DOM = {
      balanced: { select: document.getElementById('modelBalancedSelect'), custom: document.getElementById('modelBalancedCustom') },
      deep: { select: document.getElementById('modelDeepSelect'), custom: document.getElementById('modelDeepCustom') },
      fast: { select: document.getElementById('modelFastSelect'), custom: document.getElementById('modelFastCustom') },
      dreamer: { select: document.getElementById('modelDreamerSelect'), custom: document.getElementById('modelDreamerCustom') }
    };
    var modelConfigBadgeEl = document.getElementById('modelConfigBadge');
    var modelConfigStatusEl = document.getElementById('modelConfigStatus');
    var modelSaveBtnEl = document.getElementById('modelSaveBtn');
    var modelProbeBtnEl = document.getElementById('modelProbeBtn');
    var modelResetBtnEl = document.getElementById('modelResetBtn');
    var modelConfigDirty = false;
    var modelConfigLoaded = false;
    var modelConfigState = {
      defaults: {
        fast: 'gemini-3.5-flash-lite',
        balanced: 'gemini-helium',
        deep: 'gemini-4-neon',
        dreamer: 'gemini-helium'
      },
      overrides: {},
      presets: [
        { id: 'gemini-helium', label: 'Gemini Helium（推薦主力 · 高速省 Token）', priceHint: '$1.50 / $7.50' },
        { id: 'gemini-4-neon', label: 'Gemini 4 Neon（深度編碼與複雜推演）', priceHint: '$3.00 / $15.00' },
        { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon（旗艦長程推理）', priceHint: '$4.00 / $20.00' },
        { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen（上一代均衡主力）', priceHint: '$1.50 / $7.50' },
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite（極速低成本）', priceHint: '$0.30 / $2.50' }
      ]
    };

    function setModelStatusText(msg, tone) {
      if (!modelConfigStatusEl) return;
      modelConfigStatusEl.textContent = msg;
      modelConfigStatusEl.className = 'model-config-status' + (tone ? ' ' + tone : '');
    }

    function updateModelConfigBadge(overrides) {
      if (!modelConfigBadgeEl) return;
      var count = 0;
      ['fast', 'balanced', 'deep', 'dreamer'].forEach(function (k) {
        if (overrides && overrides[k]) count += 1;
      });
      modelConfigBadgeEl.textContent = count > 0 ? '已自訂 ' + count + ' 項' : '預設';
    }

    function renderModelSlotOptions(defaults, overrides, presets) {
      var list = Array.isArray(presets) && presets.length > 0 ? presets : modelConfigState.presets;
      var presetIds = list.map(function (p) { return p.id; });
      ['balanced', 'deep', 'fast', 'dreamer'].forEach(function (slot) {
        var pair = MODEL_SLOT_DOM[slot];
        if (!pair || !pair.select || !pair.custom) return;
        var defId = (defaults && defaults[slot]) || modelConfigState.defaults[slot];
        var ovId = (overrides && overrides[slot]) || '';
        pair.select.innerHTML = '';

        var optDefault = document.createElement('option');
        optDefault.value = '';
        optDefault.textContent = '系統預設（' + defId + '）';
        pair.select.appendChild(optDefault);

        list.forEach(function (p) {
          var opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = p.label + (p.priceHint ? ' · ' + p.priceHint : '');
          pair.select.appendChild(opt);
        });

        var optCustom = document.createElement('option');
        optCustom.value = '__custom__';
        optCustom.textContent = '✏️ 自訂輸入 Model ID...';
        pair.select.appendChild(optCustom);

        if (!ovId) {
          pair.select.value = '';
          pair.custom.value = '';
          pair.custom.style.display = 'none';
        } else if (presetIds.indexOf(ovId) >= 0) {
          pair.select.value = ovId;
          pair.custom.value = '';
          pair.custom.style.display = 'none';
        } else {
          pair.select.value = '__custom__';
          pair.custom.value = ovId;
          pair.custom.style.display = 'block';
        }
      });
      updateModelConfigBadge(overrides || {});
    }

    function collectModelOverridesFromUI() {
      var out = {};
      ['balanced', 'deep', 'fast', 'dreamer'].forEach(function (slot) {
        var pair = MODEL_SLOT_DOM[slot];
        if (!pair || !pair.select) return;
        var v = pair.select.value;
        if (v === '__custom__') {
          var customVal = pair.custom ? pair.custom.value.trim() : '';
          if (customVal) out[slot] = customVal;
        } else if (v) {
          out[slot] = v;
        }
      });
      return out;
    }

    function collectSelectedModelIdsForProbe() {
      var overrides = collectModelOverridesFromUI();
      var ids = [];
      ['balanced', 'deep', 'fast', 'dreamer'].forEach(function (slot) {
        var id = overrides[slot] || (modelConfigState.defaults && modelConfigState.defaults[slot]) || '';
        if (id && ids.indexOf(id) < 0) ids.push(id);
      });
      return ids;
    }

    ['balanced', 'deep', 'fast', 'dreamer'].forEach(function (slot) {
      var pair = MODEL_SLOT_DOM[slot];
      if (!pair || !pair.select || !pair.custom) return;
      pair.select.addEventListener('change', function () {
        modelConfigDirty = true;
        if (pair.select.value === '__custom__') {
          pair.custom.style.display = 'block';
          pair.custom.focus();
        } else {
          pair.custom.style.display = 'none';
        }
      });
      pair.custom.addEventListener('input', function () {
        modelConfigDirty = true;
      });
    });

    async function loadCloudModelConfig() {
      var token = (tokenInput.value || '').trim() || getConfig().token;
      var uid = (uidInput.value || '').trim() || getConfig().uid || 'zero_main';
      if (!token) {
        renderModelSlotOptions(modelConfigState.defaults, {}, modelConfigState.presets);
        setModelStatusText('請先填入 BFF_ACCESS_TOKEN 後即可讀取與套用雲端模型設定', '');
        return;
      }
      setModelStatusText('正在讀取雲端模型設定...', '');
      try {
        var res = await fetch('/v1/pet/models/config?uid=' + encodeURIComponent(uid), {
          headers: { Authorization: 'Bearer ' + token }
        });
        var data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || ('HTTP ' + res.status));
        }
        modelConfigState.defaults = data.defaults || modelConfigState.defaults;
        modelConfigState.overrides = data.overrides || {};
        if (Array.isArray(data.presets) && data.presets.length > 0) {
          modelConfigState.presets = data.presets;
        }
        renderModelSlotOptions(modelConfigState.defaults, modelConfigState.overrides, modelConfigState.presets);
        modelConfigDirty = false;
        modelConfigLoaded = true;
        var eff = data.effective || modelConfigState.defaults;
        setModelStatusText(
          '目前生效：主力 ' + eff.balanced + ' ｜ 深度 ' + eff.deep,
          'ok'
        );
      } catch (e) {
        renderModelSlotOptions(modelConfigState.defaults, modelConfigState.overrides, modelConfigState.presets);
        setModelStatusText('讀取模型設定失敗：' + (e && e.message ? e.message : String(e)), 'err');
      }
    }

    async function saveCloudModelConfig(silent) {
      var token = (tokenInput.value || '').trim() || getConfig().token;
      var uid = (uidInput.value || '').trim() || getConfig().uid || 'zero_main';
      if (!token) {
        if (!silent) setModelStatusText('請先填入連線 Token 再儲存模型設定', 'err');
        return;
      }
      if (modelSaveBtnEl) modelSaveBtnEl.disabled = true;
      if (!silent) setModelStatusText('正在儲存模型覆寫至雲端...', '');
      try {
        var overrides = collectModelOverridesFromUI();
        var res = await fetch('/v1/pet/models/config?uid=' + encodeURIComponent(uid), {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token
          },
          body: JSON.stringify({ uid: uid, overrides: overrides })
        });
        var data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || ('HTTP ' + res.status));
        }
        modelConfigState.defaults = data.defaults || modelConfigState.defaults;
        modelConfigState.overrides = data.overrides || {};
        renderModelSlotOptions(modelConfigState.defaults, modelConfigState.overrides, modelConfigState.presets);
        modelConfigDirty = false;
        var eff = data.effective || modelConfigState.defaults;
        setModelStatusText(
          '✅ 已儲存生效：主力 ' + eff.balanced + ' ｜ 深度 ' + eff.deep,
          'ok'
        );
      } catch (e) {
        if (!silent) setModelStatusText('儲存失敗：' + (e && e.message ? e.message : String(e)), 'err');
      } finally {
        if (modelSaveBtnEl) modelSaveBtnEl.disabled = false;
      }
    }

    async function probeCloudModels() {
      var token = (tokenInput.value || '').trim() || getConfig().token;
      var uid = (uidInput.value || '').trim() || getConfig().uid || 'zero_main';
      if (!token) {
        setModelStatusText('請先填入連線 Token 再測試模型連線', 'err');
        return;
      }
      var targetModels = collectSelectedModelIdsForProbe();
      if (modelProbeBtnEl) modelProbeBtnEl.disabled = true;
      setModelStatusText('正在測試 ' + targetModels.length + ' 個模型連線（' + targetModels.join(', ') + '）...', '');
      try {
        var res = await fetch('/v1/pet/models/probe?uid=' + encodeURIComponent(uid), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token
          },
          body: JSON.stringify({ uid: uid, models: targetModels })
        });
        var data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || ('HTTP ' + res.status));
        }
        var results = Array.isArray(data.results) ? data.results : [];
        var allOk = results.length > 0 && results.every(function (r) { return r.ok; });
        var lines = results.map(function (r) {
          if (r.ok) {
            return '✅ ' + r.model + '（' + r.latency_ms + 'ms）';
          }
          return '❌ ' + r.model + '（HTTP ' + r.status + '）' + (r.detail ? ' ' + String(r.detail).slice(0, 60) : '');
        });
        setModelStatusText(lines.join('\n') || '無探測結果', allOk ? 'ok' : 'err');
      } catch (e) {
        setModelStatusText('測試連線失敗：' + (e && e.message ? e.message : String(e)), 'err');
      } finally {
        if (modelProbeBtnEl) modelProbeBtnEl.disabled = false;
      }
    }

    async function resetCloudModelConfig() {
      var token = (tokenInput.value || '').trim() || getConfig().token;
      var uid = (uidInput.value || '').trim() || getConfig().uid || 'zero_main';
      if (!token) {
        setModelStatusText('請先填入連線 Token', 'err');
        return;
      }
      if (modelResetBtnEl) modelResetBtnEl.disabled = true;
      setModelStatusText('正在還原為系統預設模型...', '');
      try {
        var res = await fetch('/v1/pet/models/config?uid=' + encodeURIComponent(uid), {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token
          },
          body: JSON.stringify({ uid: uid, reset: true })
        });
        var data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || ('HTTP ' + res.status));
        }
        modelConfigState.defaults = data.defaults || modelConfigState.defaults;
        modelConfigState.overrides = {};
        renderModelSlotOptions(modelConfigState.defaults, {}, modelConfigState.presets);
        modelConfigDirty = false;
        setModelStatusText(
          '↩️ 已還原系統預設：主力 ' + modelConfigState.defaults.balanced + ' ｜ 深度 ' + modelConfigState.defaults.deep,
          'ok'
        );
      } catch (e) {
        setModelStatusText('還原失敗：' + (e && e.message ? e.message : String(e)), 'err');
      } finally {
        if (modelResetBtnEl) modelResetBtnEl.disabled = false;
      }
    }

    if (modelSaveBtnEl) modelSaveBtnEl.onclick = function () { saveCloudModelConfig(false); };
    if (modelProbeBtnEl) modelProbeBtnEl.onclick = probeCloudModels;
    if (modelResetBtnEl) modelResetBtnEl.onclick = resetCloudModelConfig;
    renderModelSlotOptions(modelConfigState.defaults, {}, modelConfigState.presets);

    function openSettings() {
      var cfg = getConfig();
      tokenInput.value = cfg.token;
      uidInput.value = cfg.uid;
      if (window.DesktopAdapter && typeof window.DesktopAdapter.onSettingsOpened === 'function') {
        window.DesktopAdapter.onSettingsOpened(cfg);
      }
      if (cfg.token) {
        loadCloudModelConfig();
      }
      PetUiA11y.openModal(modalEl);
    }

    var clearUiBtnEl = document.getElementById('clearUiBtn');
    var clearUiIdleLabel = clearUiBtnEl ? clearUiBtnEl.textContent : '清空畫面';

    document.getElementById('settingsBtn').onclick = openSettings;
    document.getElementById('closeModalBtn').onclick = function () {
      PetUiA11y.resetConfirmButton(clearUiBtnEl, clearUiIdleLabel);
      PetUiA11y.closeModal(modalEl);
    };

    // Unified Modal & Message Dropdown UX: click outside or press Esc to close cleanly, Tab trap inside open modal
    document.addEventListener('click', function (e) {
      closeAllMsgDropdowns();
      var target = e.target;
      if (target && target.classList && target.classList.contains('modal') && target.classList.contains('open')) {
        var closeBtn = target.querySelector('.modal-close-btn, .modal-close-min-btn');
        if (closeBtn) {
          closeBtn.click();
        } else {
          PetUiA11y.closeModal(target);
        }
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        PetUiA11y.handleTrapKeydown(e);
        return;
      }
      if (e.key !== 'Escape') return;
      if (e.isComposing || (typeof isImeComposing !== 'undefined' && isImeComposing)) return;
      closeAllMsgDropdowns();
      var openModals = document.querySelectorAll('.modal.open');
      if (!openModals || openModals.length === 0) return;
      var topModal = openModals[openModals.length - 1];
      var closeBtn = topModal.querySelector('.modal-close-btn, .modal-close-min-btn');
      if (closeBtn) {
        closeBtn.click();
      } else {
        PetUiA11y.closeModal(topModal);
      }
    });
    if (clearUiBtnEl) {
      clearUiBtnEl.onclick = function () {
        if (!PetUiA11y.consumeOrArmConfirm(clearUiBtnEl, '確定清空？（再點一次）', clearUiIdleLabel, 3000)) {
          showChatToast('請在 3 秒內再點一次「確定清空？」');
          return;
        }
        localStorage.removeItem('pet_ui_log');
        chatEl.innerHTML = '';
        PetUiA11y.closeModal(modalEl);
        showChatToast('已清空本機畫面紀錄');
      };
    }
    document.getElementById('saveSettingsBtn').onclick = function () {
      PetUiA11y.resetConfirmButton(clearUiBtnEl, clearUiIdleLabel);
      localStorage.setItem('pet_bff_token', tokenInput.value.trim());
      localStorage.setItem('pet_user_id', uidInput.value.trim() || 'zero_main');
      if (window.DesktopAdapter && typeof window.DesktopAdapter.onSettingsSaved === 'function') {
        window.DesktopAdapter.onSettingsSaved();
      }
      if (modelConfigDirty && modelConfigLoaded && tokenInput.value.trim()) {
        saveCloudModelConfig(true);
      }
      lastSyncedActiveAt = '';
      PetUiA11y.closeModal(modalEl);
      if (typeof window.syncPetStateFromServer === 'function') {
        window.syncPetStateFromServer(true);
      }
    };

