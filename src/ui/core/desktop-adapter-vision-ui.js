/* [DESKTOP-ADAPTER-ONLY] Do not modify during standard Web Self-Upgrade */
// 畫面感知設定面板按鈕綁定、Atlas 自動標註任務轉送、主動反應測試與訊息附帶畫面擷取。
// 依賴順序：desktop-adapter-vision-react.js 之後。
(function () {
  var da = window.__petDaInternal;

  function initElectronVisionUi() {
    if (!da.desktopModeActive || !da.hasElectronVision()) return;
    if (da.el.screenAttachBtnEl) {
      da.el.screenAttachBtnEl.style.display = 'inline-flex';
      da.updateScreenAttachButtonUi();
      da.el.screenAttachBtnEl.onclick = function () {
        da.state.screenAttachActive = !da.state.screenAttachActive;
        da.updateScreenAttachButtonUi();
      };
    }
    if (da.el.visionSettingsSectionEl) {
      da.el.visionSettingsSectionEl.style.display = 'block';
      da.loadVisionConfigIntoUi();
    }
    if (typeof window.electronPet.onProactiveVisionCandidate === 'function') {
      window.electronPet.onProactiveVisionCandidate(function (candidate) {
        da.handleProactiveVisionCandidate(candidate);
      });
    }
    if (da.el.visionCompanionModeSelectEl) {
      da.el.visionCompanionModeSelectEl.onchange = function () {
        da.saveVisionConfigFromUi();
      };
    }
    if (typeof window.electronPet.onVisionConfigUpdated === 'function') {
      window.electronPet.onVisionConfigUpdated(function (cfg) {
        da.applyVisionConfigToFields(cfg);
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
        if (!da.desktopModeActive || !job || !job.job_id) return;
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
    if (da.el.visionRefreshBtnEl) {
      da.el.visionRefreshBtnEl.onclick = function () {
        da.saveVisionConfigFromUi();
        setTimeout(da.refreshVisionStatus, 80);
      };
    }
    if (da.el.visionResolutionSelectEl) {
      da.el.visionResolutionSelectEl.onchange = function () {
        da.saveVisionConfigFromUi();
      };
    }
    if (da.el.visionCropModeSelectEl) {
      da.el.visionCropModeSelectEl.onchange = function () {
        da.saveVisionConfigFromUi();
      };
    }
    if (da.el.visionOpenHintsBtnEl) {
      da.el.visionOpenHintsBtnEl.onclick = function () {
        if (!window.electronPet || typeof window.electronPet.openVisionHintsFile !== 'function') return;
        Promise.resolve(window.electronPet.openVisionHintsFile())
          .then(function (res) {
            if (!da.el.visionHintsStatusEl) return;
            if (res && res.ok) {
              da.el.visionHintsStatusEl.textContent = (res.created ? '✅ 已自動建立並開啟本機規則檔' : '📂 已開啟本機規則檔（改完儲存即自動熱重載）');
            } else {
              da.el.visionHintsStatusEl.textContent = '⚠️ 開啟失敗：' + ((res && res.error) || '未知錯誤');
            }
          })
          .catch(function (err) {
            if (da.el.visionHintsStatusEl) {
              da.el.visionHintsStatusEl.textContent = '⚠️ 開啟失敗：' + (err && err.message ? err.message : String(err));
            }
          });
      };
    }
    if (da.el.visionOpenVlmPromptsBtnEl) {
      da.el.visionOpenVlmPromptsBtnEl.onclick = function () {
        if (!window.electronPet || typeof window.electronPet.openVlmPromptsFile !== 'function') return;
        Promise.resolve(window.electronPet.openVlmPromptsFile())
          .then(function (res) {
            if (!da.el.visionHintsStatusEl) return;
            if (res && res.ok) {
              da.el.visionHintsStatusEl.textContent = (res.created ? '✅ 已自動建立並開啟 VLM 摘要提示詞檔' : '📂 已開啟 VLM 摘要提示詞檔（改完儲存即熱重載）');
            } else {
              da.el.visionHintsStatusEl.textContent = '⚠️ 開啟失敗：' + ((res && res.error) || '未知錯誤');
            }
          })
          .catch(function (err) {
            if (da.el.visionHintsStatusEl) {
              da.el.visionHintsStatusEl.textContent = '⚠️ 開啟失敗：' + (err && err.message ? err.message : String(err));
            }
          });
      };
    }
    if (da.el.visionOpenPetStyleBtnEl) {
      da.el.visionOpenPetStyleBtnEl.onclick = function () {
        if (!window.electronPet || typeof window.electronPet.openPetStyleFile !== 'function') return;
        Promise.resolve(window.electronPet.openPetStyleFile())
          .then(function (res) {
            if (!da.el.visionHintsStatusEl) return;
            if (res && res.ok) {
              da.el.visionHintsStatusEl.textContent = (res.created ? '✅ 已自動建立並開啟桌寵廣東話風格檔' : '📂 已開啟桌寵廣東話風格檔（免部署即刻生效）');
            } else {
              da.el.visionHintsStatusEl.textContent = '⚠️ 開啟失敗：' + ((res && res.error) || '未知錯誤');
            }
          })
          .catch(function (err) {
            if (da.el.visionHintsStatusEl) {
              da.el.visionHintsStatusEl.textContent = '⚠️ 開啟失敗：' + (err && err.message ? err.message : String(err));
            }
          });
      };
    }
    if (da.el.visionReloadHintsBtnEl) {
      da.el.visionReloadHintsBtnEl.onclick = function () {
        if (!window.electronPet || typeof window.electronPet.reloadVisionHintsFile !== 'function') return;
        Promise.resolve(window.electronPet.reloadVisionHintsFile())
          .then(function (cfg) {
            if (cfg) {
              da.applyVisionConfigToFields(cfg);
              if (da.el.visionHintsStatusEl && !cfg.appHintsError) {
                da.el.visionHintsStatusEl.textContent = '🔄 已從本機檔重新載入 ' + ((cfg.appHints && cfg.appHints.length) || 0) + ' 條規則';
              }
            }
          })
          .catch(function () {});
      };
    }
    if (da.el.visionSaveHintsBtnEl) {
      da.el.visionSaveHintsBtnEl.onclick = function () {
        da.saveVisionConfigFromUi({ includeHints: true });
      };
    }
    if (da.el.visionDebugBtnEl) {
      da.el.visionDebugBtnEl.onclick = function () {
        if (window.electronPet && typeof window.electronPet.openExternal === 'function') {
          window.electronPet.openExternal('http://127.0.0.1:8766/debug');
        } else {
          window.open('http://127.0.0.1:8766/debug', '_blank');
        }
      };
    }
    if (da.el.visionTestBtnEl) {
      da.el.visionTestBtnEl.onclick = function () {
        da.saveVisionConfigFromUi();
        da.el.visionTestBtnEl.disabled = true;
        if (da.el.visionStatusDetailEl) {
          var activeTestModel = (da.el.visionModelInputEl && da.el.visionModelInputEl.value.trim()) || (da.state.cachedVisionConfig && da.state.cachedVisionConfig.model) || 'qwen3.5:9b';
          da.el.visionStatusDetailEl.textContent = '正在擷取畫面並交由本機 ' + activeTestModel + ' 分析中...';
        }
        Promise.resolve(window.electronPet.captureScreenContext({
          mode: 'local_vlm',
          userPrompt: '請簡短摘要目前螢幕畫面內容'
        }))
          .then(function (res) {
            if (!da.el.visionStatusDetailEl) return;
            if (res && res.ok) {
              da.el.visionStatusDetailEl.textContent = '✅ 成功（' + (res.elapsed_ms || 0) + 'ms）：' + (res.summary || '已擷取畫面');
            } else {
              da.el.visionStatusDetailEl.textContent = '⚠️ ' + ((res && (res.reason || res.error)) || '測試失敗');
            }
          })
          .catch(function (err) {
            if (da.el.visionStatusDetailEl) {
              da.el.visionStatusDetailEl.textContent = '⚠️ 測試失敗：' + (err && err.message ? err.message : String(err));
            }
          })
          .finally(function () {
            da.el.visionTestBtnEl.disabled = false;
          });
      };
    }
    if (da.el.visionProactiveTestBtnEl && typeof window.electronPet.testProactiveVision === 'function') {
      da.el.visionProactiveTestBtnEl.onclick = async function () {
        da.saveVisionConfigFromUi();
        da.el.visionProactiveTestBtnEl.disabled = true;
        if (da.el.visionStatusDetailEl) {
          da.el.visionStatusDetailEl.textContent = '正在擷取畫面並生成主動反應氣泡...';
        }
        try {
          var candidate = await window.electronPet.testProactiveVision();
          if (!candidate || !candidate.ok) {
            if (da.el.visionStatusDetailEl) {
              da.el.visionStatusDetailEl.textContent = '⚠️ ' + ((candidate && (candidate.reason || candidate.error)) || '無法分析畫面');
            }
            return;
          }
          var outcome = await da.handleProactiveVisionCandidate(candidate, { force: true });
          if (da.el.visionStatusDetailEl) {
            if (outcome && outcome.shown) {
              da.el.visionStatusDetailEl.textContent = '✅ 已彈出主動氣泡：「' + outcome.reply + '」';
            } else {
              da.el.visionStatusDetailEl.textContent = '⚠️ ' + ((outcome && outcome.error) || 'Gemini 暫時選擇略過反應');
            }
          }
        } catch (err) {
          if (da.el.visionStatusDetailEl) {
            da.el.visionStatusDetailEl.textContent = '⚠️ 測試失敗：' + (err && err.message ? err.message : String(err));
          }
        } finally {
          da.el.visionProactiveTestBtnEl.disabled = false;
        }
      };
    }
  }

  async function prepareScreenContext(userText, onCapturing) {
    if (!da.desktopModeActive || !da.hasElectronVision()) {
      return { attach: false };
    }
    var trimmed = typeof userText === 'string' ? userText.trim() : '';
    var autoTriggered = Boolean(trimmed && da.constants.SCREEN_INTENT_PATTERN.test(trimmed));
    if (!da.state.screenAttachActive && !autoTriggered) {
      return { attach: false };
    }
    da.state.screenAttachActive = false;
    da.updateScreenAttachButtonUi();

    var mode = (da.state.cachedVisionConfig && da.state.cachedVisionConfig.allowCloudFallback && da.constants.CLOUD_DETAIL_PATTERN.test(trimmed))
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


  da.initElectronVisionUi = initElectronVisionUi;
  da.prepareScreenContext = prepareScreenContext;
})();
