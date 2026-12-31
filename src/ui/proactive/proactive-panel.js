// 主動關懷設定面板渲染、排程類型欄位切換、表單重設／編輯、AI 隨機開關、啟停與二次確認刪除。
// 依賴順序：proactive-audio-notify.js 之後。
    function formatScheduleBadge(rule) {
      if (rule.scheduleType === 'once') {
        return '⏰ 單次 ' + (rule.date ? rule.date + ' ' : '') + (rule.time || '09:00');
      }
      if (rule.scheduleType === 'daily') return '每日 ' + (rule.time || '09:00');
      if (rule.scheduleType === 'interval') return '每 ' + (rule.intervalMinutes || 60) + ' 分鐘';
      return '閒置 ' + (rule.intervalMinutes || 120) + ' 分鐘';
    }

    function renderProactivePanel() {
      var store = loadProactiveStore();
      proactiveGlobalLabelEl.textContent = '主動關懷總開關：' + (store.globalEnabled ? '🟢 啟用中' : '⚪ 已停用');
      if (toggleAlarmSoundBtnEl) {
        var soundOn = store.alarmSoundEnabled !== false;
        toggleAlarmSoundBtnEl.textContent = soundOn ? '🔊 提示音：開啟' : '🔇 提示音：靜音';
        if (soundOn) {
          toggleAlarmSoundBtnEl.classList.add('active');
        } else {
          toggleAlarmSoundBtnEl.classList.remove('active');
        }
      }
      if (toggleSysNotifyBtnEl) {
        var perm = typeof window.Notification !== 'undefined' ? window.Notification.permission : 'unsupported';
        if (perm === 'denied') {
          toggleSysNotifyBtnEl.textContent = '系統通知：🚫 已封鎖';
          toggleSysNotifyBtnEl.classList.remove('active');
        } else if (perm === 'granted' && store.sysNotifyEnabled) {
          toggleSysNotifyBtnEl.textContent = '系統通知：🟢 開啟';
          toggleSysNotifyBtnEl.classList.add('active');
        } else if (store.sysNotifyEnabled) {
          toggleSysNotifyBtnEl.textContent = '系統通知：🟡 待授權';
          toggleSysNotifyBtnEl.classList.remove('active');
        } else {
          toggleSysNotifyBtnEl.textContent = '系統通知：⚪ 關閉';
          toggleSysNotifyBtnEl.classList.remove('active');
        }
      }
      var idleMin = Math.floor((Date.now() - lastUserActivityAt) / 60000);
      proactiveIdleInfoEl.textContent = '目前閒置約 ' + idleMin + ' 分鐘 ｜ 共 ' + store.rules.length + ' 筆排程';
      proactiveRuleListEl.innerHTML = '';

      if (store.rules.length === 0) {
        var emptyEl = document.createElement('div');
        emptyEl.className = 'proactive-empty-state';
        emptyEl.textContent = '目前尚無排程，可展開下方「＋ 新增／編輯排程」建立。';
        proactiveRuleListEl.appendChild(emptyEl);
        var emptyFormCollapseEl = document.getElementById('proactiveFormCollapse');
        if (emptyFormCollapseEl) emptyFormCollapseEl.open = true;
        return;
      }

      store.rules.forEach(function (rule) {
        var item = document.createElement('div');
        item.className = 'rule-item' + (rule.enabled ? '' : ' disabled') + (editingRuleId === rule.id ? ' editing' : '');

        var info = document.createElement('div');
        info.className = 'rule-info';

        var titleRow = document.createElement('div');
        titleRow.className = 'rule-title-row';

        var nameEl = document.createElement('span');
        nameEl.className = 'rule-name';
        nameEl.textContent = rule.title;

        var badgeEl = document.createElement('span');
        badgeEl.className = 'rule-badge' + (rule.scheduleType === 'once' ? ' once-badge' : '');
        badgeEl.textContent = formatScheduleBadge(rule);

        titleRow.appendChild(nameEl);
        titleRow.appendChild(badgeEl);

        if (rule.scheduleType === 'once' && (rule.completedAt || (!rule.enabled && rule.lastTriggeredAt))) {
          var doneBadgeEl = document.createElement('span');
          doneBadgeEl.className = 'rule-badge done-badge';
          doneBadgeEl.textContent = '✅ 已完成';
          titleRow.appendChild(doneBadgeEl);
        }

        if (rule.aiGenerated) {
          var aiBadgeEl = document.createElement('span');
          aiBadgeEl.className = 'rule-badge ai-badge';
          aiBadgeEl.textContent = '✨ AI 隨機生成';
          titleRow.appendChild(aiBadgeEl);
        }

        var msgEl = document.createElement('div');
        msgEl.className = 'rule-msg';
        msgEl.textContent = (rule.aiGenerated ? '參考提示：' : '') + rule.message;

        info.appendChild(titleRow);
        info.appendChild(msgEl);

        var actions = document.createElement('div');
        actions.className = 'rule-actions';

        var editBtn = document.createElement('button');
        editBtn.className = 'btn-sm';
        editBtn.textContent = editingRuleId === rule.id ? '編輯中' : '編輯';
        editBtn.onclick = function () {
          startEditProactiveRule(rule.id);
        };

        var aiToggleBtn = document.createElement('button');
        aiToggleBtn.className = 'btn-sm' + (rule.aiGenerated ? ' ai-active' : '');
        aiToggleBtn.textContent = rule.aiGenerated ? '✨ AI隨機:開' : '✨ AI隨機:關';
        aiToggleBtn.title = '切換每次由 AI 隨機生成適合主題的句子';
        aiToggleBtn.onclick = function () {
          toggleProactiveRuleAi(rule.id);
        };

        var toggleBtn = document.createElement('button');
        toggleBtn.className = 'btn-sm';
        toggleBtn.textContent = rule.enabled ? '停用' : '啟用';
        toggleBtn.onclick = function () {
          toggleProactiveRule(rule.id);
        };

        var delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn-sm danger';
        delBtn.textContent = '刪除';
        delBtn.onclick = function () {
          if (window.PetUiA11y && !window.PetUiA11y.consumeOrArmConfirm(delBtn, '確定刪除？', '刪除', 3000)) {
            if (typeof showChatToast === 'function') {
              showChatToast('請在 3 秒內再點一次「確定刪除？」');
            }
            return;
          }
          deleteProactiveRule(rule.id);
        };

        actions.appendChild(editBtn);
        actions.appendChild(aiToggleBtn);
        actions.appendChild(toggleBtn);
        actions.appendChild(delBtn);

        item.appendChild(info);
        item.appendChild(actions);
        proactiveRuleListEl.appendChild(item);
      });
    }

    function syncRuleTypeInputVisibility() {
      var val = ruleTypeSelectEl.value;
      if (val === 'once') {
        if (ruleDateWrapEl) ruleDateWrapEl.style.display = 'block';
        if (ruleDateInputEl && !ruleDateInputEl.value) {
          ruleDateInputEl.value = getLocalTodayDateStr();
        }
        if (ruleTimeLabelEl) ruleTimeLabelEl.textContent = '提醒時間 (HH:mm)';
        ruleTimeWrapEl.style.display = 'block';
        ruleIntervalWrapEl.style.display = 'none';
      } else if (val === 'daily') {
        if (ruleDateWrapEl) ruleDateWrapEl.style.display = 'none';
        if (ruleTimeLabelEl) ruleTimeLabelEl.textContent = '每日時間 (HH:mm)';
        ruleTimeWrapEl.style.display = 'block';
        ruleIntervalWrapEl.style.display = 'none';
      } else {
        if (ruleDateWrapEl) ruleDateWrapEl.style.display = 'none';
        ruleTimeWrapEl.style.display = 'none';
        ruleIntervalWrapEl.style.display = 'block';
      }
    }

    function resetProactiveForm() {
      editingRuleId = null;
      ruleTitleInputEl.value = '';
      ruleMsgInputEl.value = '';
      ruleTypeSelectEl.value = 'daily';
      if (ruleDateInputEl) ruleDateInputEl.value = getLocalTodayDateStr();
      ruleTimeInputEl.value = '09:00';
      ruleIntervalInputEl.value = '60';
      if (ruleAiGenInputEl) ruleAiGenInputEl.checked = false;
      syncRuleTypeInputVisibility();
      if (addRuleBtnEl) addRuleBtnEl.textContent = '＋ 新增排程';
      if (cancelEditRuleBtnEl) cancelEditRuleBtnEl.style.display = 'none';
    }

    function startEditProactiveRule(ruleId) {
      var store = loadProactiveStore();
      var target = null;
      for (var i = 0; i < store.rules.length; i++) {
        if (store.rules[i].id === ruleId) {
          target = store.rules[i];
          break;
        }
      }
      if (!target) return;
      editingRuleId = ruleId;
      ruleTitleInputEl.value = target.title || '';
      ruleMsgInputEl.value = target.message || '';
      ruleTypeSelectEl.value = target.scheduleType || 'daily';
      if (ruleDateInputEl) ruleDateInputEl.value = target.date || getLocalTodayDateStr();
      ruleTimeInputEl.value = target.time || '09:00';
      ruleIntervalInputEl.value = String(target.intervalMinutes || 60);
      if (ruleAiGenInputEl) ruleAiGenInputEl.checked = Boolean(target.aiGenerated);
      syncRuleTypeInputVisibility();
      if (addRuleBtnEl) addRuleBtnEl.textContent = '💾 儲存修改';
      if (cancelEditRuleBtnEl) cancelEditRuleBtnEl.style.display = 'inline-block';
      var formCollapseEl = document.getElementById('proactiveFormCollapse');
      if (formCollapseEl) formCollapseEl.open = true;
      renderProactivePanel();
      ruleTitleInputEl.focus();
    }

    function toggleProactiveRuleAi(ruleId) {
      var store = loadProactiveStore();
      store.rules.forEach(function (r) {
        if (r.id === ruleId) r.aiGenerated = !r.aiGenerated;
      });
      saveProactiveStore(store);
      renderProactivePanel();
      pushProactiveToCloud(store);
    }

    function toggleProactiveRule(ruleId) {
      var store = loadProactiveStore();
      var now = new Date();
      var todayStr = getLocalTodayDateStr();
      var nowMin = now.getHours() * 60 + now.getMinutes();
      store.rules.forEach(function (r) {
        if (r.id === ruleId) {
          r.enabled = !r.enabled;
          if (r.enabled && r.scheduleType === 'once') {
            r.completedAt = null;
            r.lastTriggeredAt = null;
            var targetMin = parseClientTimeMinutes(r.time);
            if (!r.date || r.date < todayStr || (r.date === todayStr && targetMin <= nowMin)) {
              r.date = targetMin > nowMin ? todayStr : addDaysToLocalDateStr(todayStr, 1);
            }
          }
        }
      });
      saveProactiveStore(store);
      renderProactivePanel();
      pushProactiveToCloud(store);
    }

    function deleteProactiveRule(ruleId) {
      var store = loadProactiveStore();
      store.rules = store.rules.filter(function (r) { return r.id !== ruleId; });
      if (editingRuleId === ruleId) {
        resetProactiveForm();
      }
      saveProactiveStore(store);
      renderProactivePanel();
      pushProactiveToCloud(store);
    }

