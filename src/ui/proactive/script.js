// Proactive 入口與事件綁定：面板開關、規則新增／編輯儲存、測試按鈕、全域監聽與 30s 檢查排程啟動。
// 依賴順序：proactive 模組最後一支（位於所有 proactive-*.js 之後）。
    ruleTypeSelectEl.onchange = syncRuleTypeInputVisibility;

    document.getElementById('proactiveBtn').onclick = function () {
      unlockAlarmAudio();
      requestNotificationPermissionIfAppropriate(false);
      renderProactivePanel();
      if (window.PetUiA11y) {
        window.PetUiA11y.openModal(proactiveModalEl);
      } else {
        proactiveModalEl.classList.add('open');
      }
      fetchProactiveFromCloud(false);
    };

    document.getElementById('closeProactiveModalBtn').onclick = function () {
      resetProactiveForm();
      if (window.PetUiA11y) {
        window.PetUiA11y.closeModal(proactiveModalEl);
      } else {
        proactiveModalEl.classList.remove('open');
      }
    };

    document.getElementById('toggleGlobalProactiveBtn').onclick = function () {
      var store = loadProactiveStore();
      store.globalEnabled = !store.globalEnabled;
      saveProactiveStore(store);
      renderProactivePanel();
      pushProactiveToCloud(store);
    };

    if (toggleAlarmSoundBtnEl) {
      toggleAlarmSoundBtnEl.onclick = function () {
        unlockAlarmAudio();
        var store = loadProactiveStore();
        store.alarmSoundEnabled = store.alarmSoundEnabled === false;
        if (!store.alarmSoundEnabled) {
          stopAlarmSound();
        }
        saveProactiveStore(store);
        renderProactivePanel();
      };
    }

    if (testAlarmSoundBtnEl) {
      testAlarmSoundBtnEl.onclick = function () {
        unlockAlarmAudio();
        startAlarmSound({ scheduleType: 'once' }, true);
      };
    }

    if (toggleSysNotifyBtnEl) {
      toggleSysNotifyBtnEl.onclick = async function () {
        var store = loadProactiveStore();
        if (!store.sysNotifyEnabled || (typeof window.Notification !== 'undefined' && window.Notification.permission === 'default')) {
          store.sysNotifyEnabled = true;
          store.sysNotifyExplicit = true;
          saveProactiveStore(store);
          await requestNotificationPermissionIfAppropriate(true);
        } else {
          store.sysNotifyEnabled = false;
          store.sysNotifyExplicit = true;
          saveProactiveStore(store);
        }
        renderProactivePanel();
      };
    }

    if (cancelEditRuleBtnEl) {
      cancelEditRuleBtnEl.onclick = function () {
        resetProactiveForm();
        renderProactivePanel();
      };
    }

    document.getElementById('addRuleBtn').onclick = function () {
      unlockAlarmAudio();
      requestNotificationPermissionIfAppropriate(false);

      var stype = ruleTypeSelectEl.value || 'daily';
      var defaultTitle = stype === 'once' ? '單次鬧鐘提醒' : stype === 'daily' ? '每日問候' : stype === 'interval' ? '定時提醒' : '閒置關懷';
      var title = ruleTitleInputEl.value.trim() || defaultTitle;
      var msg = ruleMsgInputEl.value.trim() || (stype === 'once' ? '⏰ 主人！約定好的時間到啦！' : '主人～記得休息一下喝口水喔！🐾');
      var timeVal = normalizeClientTime(ruleTimeInputEl.value, '09:00');
      var intervalVal = Math.max(1, parseInt(ruleIntervalInputEl.value, 10) || 60);
      var aiGenVal = Boolean(ruleAiGenInputEl && ruleAiGenInputEl.checked);
      var dateVal = '';
      if (stype === 'once') {
        var rawDateVal = ruleDateInputEl ? ruleDateInputEl.value.trim() : '';
        var todayStr = getLocalTodayDateStr();
        if (/^\d{4}-\d{2}-\d{2}$/.test(rawDateVal)) {
          dateVal = rawDateVal;
        } else {
          var now = new Date();
          var nowMin = now.getHours() * 60 + now.getMinutes();
          dateVal = parseClientTimeMinutes(timeVal) > nowMin ? todayStr : addDaysToLocalDateStr(todayStr, 1);
        }
      }

      var store = loadProactiveStore();
      if (editingRuleId) {
        var updated = false;
        store.rules = store.rules.map(function (r) {
          if (r.id === editingRuleId) {
            updated = true;
            var nextRule = {
              id: r.id,
              title: title,
              message: msg,
              scheduleType: stype,
              time: timeVal,
              intervalMinutes: intervalVal,
              enabled: stype === 'once' ? true : r.enabled,
              aiGenerated: aiGenVal,
              createdAt: r.createdAt || new Date().toISOString(),
              lastTriggeredAt: stype === 'once' ? null : (r.lastTriggeredAt || null)
            };
            if (stype === 'once') {
              nextRule.date = dateVal;
              nextRule.completedAt = null;
            }
            return nextRule;
          }
          return r;
        });
        if (!updated) {
          var fallbackRule = {
            id: 'rule-' + Date.now().toString(36),
            title: title,
            message: msg,
            scheduleType: stype,
            time: timeVal,
            intervalMinutes: intervalVal,
            enabled: true,
            aiGenerated: aiGenVal,
            createdAt: new Date().toISOString(),
            lastTriggeredAt: null
          };
          if (stype === 'once') {
            fallbackRule.date = dateVal;
            fallbackRule.completedAt = null;
          }
          store.rules.push(fallbackRule);
        }
      } else {
        var createdRule = {
          id: 'rule-' + Date.now().toString(36),
          title: title,
          message: msg,
          scheduleType: stype,
          time: timeVal,
          intervalMinutes: intervalVal,
          enabled: true,
          aiGenerated: aiGenVal,
          createdAt: new Date().toISOString(),
          lastTriggeredAt: null
        };
        if (stype === 'once') {
          createdRule.date = dateVal;
          createdRule.completedAt = null;
        }
        store.rules.push(createdRule);
      }
      saveProactiveStore(store);
      resetProactiveForm();
      renderProactivePanel();
      pushProactiveToCloud(store);
    };

    document.getElementById('testProactiveBubbleBtn').onclick = async function () {
      unlockAlarmAudio();
      var triggered = await checkDueProactiveRules(false);
      if (!triggered) {
        await checkDueProactiveRules(true);
      }
      if (window.PetUiA11y) {
        window.PetUiA11y.closeModal(proactiveModalEl);
      } else {
        proactiveModalEl.classList.remove('open');
      }
    };

    document.getElementById('syncProactiveCloudBtn').onclick = async function () {
      var cfg = getConfig();
      if (!cfg.token) {
        if (window.PetUiA11y) {
          window.PetUiA11y.closeModal(proactiveModalEl);
        } else {
          proactiveModalEl.classList.remove('open');
        }
        openSettings();
        return;
      }
      var store = loadProactiveStore();
      await pushProactiveToCloud(store);
    };

    if (proactiveStopAlarmBtnEl) {
      proactiveStopAlarmBtnEl.onclick = function () {
        stopAlarmSound();
        proactiveBubbleEl.classList.remove('show');
      };
    }

    document.getElementById('proactiveCloseBtn').onclick = function () {
      stopAlarmSound();
      proactiveBubbleEl.classList.remove('show');
    };

    document.getElementById('proactiveReplyBtn').onclick = function () {
      stopAlarmSound();
      proactiveBubbleEl.classList.remove('show');
      if (activeBubbleRule) {
        inputEl.value = '收到你的「' + activeBubbleRule.title + '」提醒囉！';
      }
      inputEl.focus();
    };

    window.refreshProactiveScheduleFromCloud = fetchProactiveFromCloud;
    window.addEventListener(PET_UI_EVENTS.PROACTIVE_RULES_UPDATED, function () {
      requestNotificationPermissionIfAppropriate(false);
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        checkDueProactiveRules(false);
      }
    });
    window.addEventListener('pointerdown', unlockAlarmAudio, { passive: true });
    window.addEventListener('keydown', unlockAlarmAudio, { passive: true });
    window.addEventListener('pointerdown', markUserActivity);
    fetchProactiveFromCloud(true);
    setInterval(function () {
      checkDueProactiveRules(false);
    }, 30000);
