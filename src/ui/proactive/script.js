// ==================== [PROACTIVE_MESSAGES] ====================
    var PROACTIVE_STORAGE_KEY = 'pet_proactive_store_v1';
    var UPGRADE_TRACK_STORAGE_KEY = 'pet_upgrade_tracking_v1';
    var proactiveModalEl = document.getElementById('proactiveModal');
    var proactiveRuleListEl = document.getElementById('proactiveRuleList');
    var proactiveGlobalLabelEl = document.getElementById('proactiveGlobalLabel');
    var proactiveIdleInfoEl = document.getElementById('proactiveIdleInfo');
    var toggleSysNotifyBtnEl = document.getElementById('toggleSysNotifyBtn');
    var toggleAlarmSoundBtnEl = document.getElementById('toggleAlarmSoundBtn');
    var testAlarmSoundBtnEl = document.getElementById('testAlarmSoundBtn');
    var ruleTypeSelectEl = document.getElementById('ruleTypeSelect');
    var ruleDateWrapEl = document.getElementById('ruleDateWrap');
    var ruleDateInputEl = document.getElementById('ruleDateInput');
    var ruleTimeWrapEl = document.getElementById('ruleTimeWrap');
    var ruleTimeLabelEl = document.getElementById('ruleTimeLabel');
    var ruleIntervalWrapEl = document.getElementById('ruleIntervalWrap');
    var ruleTitleInputEl = document.getElementById('ruleTitleInput');
    var ruleTimeInputEl = document.getElementById('ruleTimeInput');
    var ruleIntervalInputEl = document.getElementById('ruleIntervalInput');
    var ruleMsgInputEl = document.getElementById('ruleMsgInput');
    var ruleAiGenInputEl = document.getElementById('ruleAiGenInput');
    var proactiveBubbleEl = document.getElementById('proactiveBubble');
    var proactiveBubbleIconEl = document.getElementById('proactiveBubbleIcon');
    var proactiveBubbleTitleEl = document.getElementById('proactiveBubbleTitle');
    var proactiveBubbleTextEl = document.getElementById('proactiveBubbleText');
    var proactiveStopAlarmBtnEl = document.getElementById('proactiveStopAlarmBtn');
    var proactiveSyncStatusEl = document.getElementById('proactiveSyncStatus');
    var addRuleBtnEl = document.getElementById('addRuleBtn');
    var cancelEditRuleBtnEl = document.getElementById('cancelEditRuleBtn');
    var activeBubbleRule = null;
    var editingRuleId = null;
    var isGeneratingProactiveAi = false;
    var isCheckingDueRules = false;
    var isCheckingUpgradeTrack = false;
    var upgradeWatchTimer = null;
    var recentTriggeredProactiveKeys = {};
    var alarmAudioCtx = null;
    var alarmLoopTimer = null;
    var alarmAutoStopTimer = null;
    var activeAlarmNodes = [];
    var isAlarmRinging = false;

    function buildProactiveDedupKey(rule) {
      if (!rule || typeof rule !== 'object') return '';
      var ruleId = rule.id || rule.title || 'rule';
      var trigTag = rule.lastTriggeredAt || '';
      return ruleId + '@' + trigTag;
    }

    function hasRecentlyTriggeredProactiveRule(rule) {
      if (!rule || typeof rule !== 'object') return false;
      var now = Date.now();
      var ruleId = rule.id || rule.title || 'rule';
      var idTs = recentTriggeredProactiveKeys['id:' + ruleId];
      if (idTs && (now - idTs < 45000)) {
        return true;
      }
      var exactKey = buildProactiveDedupKey(rule);
      if (exactKey && rule.lastTriggeredAt && recentTriggeredProactiveKeys['key:' + exactKey]) {
        return true;
      }
      return false;
    }

    function markProactiveRuleTriggered(rule) {
      if (!rule || typeof rule !== 'object') return;
      var now = Date.now();
      var ruleId = rule.id || rule.title || 'rule';
      recentTriggeredProactiveKeys['id:' + ruleId] = now;
      var exactKey = buildProactiveDedupKey(rule);
      if (exactKey && rule.lastTriggeredAt) {
        recentTriggeredProactiveKeys['key:' + exactKey] = now;
      }
    }

    function getLocalTodayDateStr() {
      var now = new Date();
      return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    }

    function addDaysToLocalDateStr(dateStr, days) {
      var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec((dateStr || '').trim());
      if (!m) return getLocalTodayDateStr();
      var dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days);
      return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
    }

    function normalizeClientTime(raw, fallback) {
      var m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec((raw || '').trim());
      if (!m) return fallback || '09:00';
      return String(m[1]).padStart(2, '0') + ':' + String(m[2]).padStart(2, '0');
    }

    function parseClientTimeMinutes(timeStr) {
      var norm = normalizeClientTime(timeStr, '09:00');
      var parts = norm.split(':');
      return (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
    }

    function createDefaultProactiveStore() {
      var nowIso = new Date().toISOString();
      return {
        globalEnabled: true,
        sysNotifyEnabled: true,
        sysNotifyExplicit: false,
        alarmSoundEnabled: true,
        rules: [
          {
            id: 'daily-morning',
            title: '每日早安問候',
            message: '早安主人！新的一天開始囉，今天有什麼計畫想跟我分享嗎？☀️',
            scheduleType: 'daily',
            time: '09:00',
            intervalMinutes: 60,
            enabled: true,
            aiGenerated: false,
            createdAt: nowIso,
            lastTriggeredAt: null
          },
          {
            id: 'idle-care',
            title: '閒置關懷提醒',
            message: '主人忙了好一陣子呢，記得站起來伸個懶腰、喝口水休息一下喔！🐾',
            scheduleType: 'idle',
            time: '00:00',
            intervalMinutes: 120,
            enabled: true,
            aiGenerated: false,
            createdAt: nowIso,
            lastTriggeredAt: null
          }
        ]
      };
    }

    function loadProactiveStore() {
      try {
        var raw = localStorage.getItem(PROACTIVE_STORAGE_KEY);
        if (!raw) return createDefaultProactiveStore();
        var parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.rules)) {
          return createDefaultProactiveStore();
        }
        parsed.sysNotifyExplicit = Boolean(parsed.sysNotifyExplicit);
        if (!parsed.sysNotifyExplicit && typeof window.Notification !== 'undefined' && window.Notification.permission === 'granted') {
          parsed.sysNotifyEnabled = true;
        } else {
          parsed.sysNotifyEnabled = Boolean(parsed.sysNotifyEnabled);
        }
        parsed.alarmSoundEnabled = parsed.alarmSoundEnabled !== false;
        parsed.rules.forEach(function (r) {
          if (r && typeof r === 'object') {
            r.aiGenerated = Boolean(r.aiGenerated);
          }
        });
        return parsed;
      } catch (e) {
        return createDefaultProactiveStore();
      }
    }

    function saveProactiveStore(store) {
      localStorage.setItem(PROACTIVE_STORAGE_KEY, JSON.stringify(store));
    }

    function setProactiveSyncStatus(text, tone) {
      if (!proactiveSyncStatusEl) return;
      proactiveSyncStatusEl.textContent = text || '';
      proactiveSyncStatusEl.className = 'proactive-sync-status' + (tone ? ' ' + tone : '');
    }

    function getClientTimeZone() {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Taipei';
      } catch (e) {
        return 'Asia/Taipei';
      }
    }

    function applyCloudProactiveData(data) {
      if (!data || typeof data !== 'object' || !Array.isArray(data.rules)) return null;
      var localStore = loadProactiveStore();
      var nextStore = {
        globalEnabled: data.globalEnabled !== undefined ? Boolean(data.globalEnabled) : true,
        sysNotifyEnabled: Boolean(localStore.sysNotifyEnabled),
        sysNotifyExplicit: Boolean(localStore.sysNotifyExplicit),
        alarmSoundEnabled: localStore.alarmSoundEnabled !== false,
        rules: data.rules.map(function (r) {
          var mapped = {
            id: r.id,
            title: r.title,
            message: r.message,
            scheduleType: r.scheduleType || 'daily',
            time: r.time || '09:00',
            intervalMinutes: Number(r.intervalMinutes) || 60,
            enabled: r.enabled !== undefined ? Boolean(r.enabled) : true,
            aiGenerated: Boolean(r.aiGenerated || r.ai_generated),
            createdAt: r.createdAt || new Date().toISOString(),
            lastTriggeredAt: r.lastTriggeredAt || null
          };
          if (r.date) mapped.date = r.date;
          if (r.completedAt !== undefined) mapped.completedAt = r.completedAt || null;
          return mapped;
        })
      };
      saveProactiveStore(nextStore);
      if (proactiveModalEl && proactiveModalEl.classList.contains('open')) {
        renderProactivePanel();
      }
      return nextStore;
    }

    async function fetchProactiveFromCloud(quiet) {
      var cfg = getConfig();
      if (!cfg.token) {
        if (!quiet) setProactiveSyncStatus('未連線（僅本機）', '');
        return false;
      }
      if (!quiet) setProactiveSyncStatus('☁️ 載入雲端中...', '');
      try {
        var res = await fetch('/v1/pet/proactive?uid=' + encodeURIComponent(cfg.uid), {
          headers: { 'Authorization': 'Bearer ' + cfg.token }
        });
        if (!res.ok) {
          setProactiveSyncStatus('⚠️ 雲端載入失敗', 'err');
          return false;
        }
        var data = await res.json();
        if (data && data.ok && Array.isArray(data.rules)) {
          applyCloudProactiveData(data);
          setProactiveSyncStatus('☁️ 已從雲端同步', 'ok');
          return true;
        }
      } catch (e) {
        setProactiveSyncStatus('⚠️ 雲端連線異常', 'err');
      }
      return false;
    }

    async function pushProactiveToCloud(storeOverride) {
      var cfg = getConfig();
      if (!cfg.token) {
        setProactiveSyncStatus('未連線（僅儲存於本機）', '');
        return false;
      }
      var store = storeOverride || loadProactiveStore();
      setProactiveSyncStatus('☁️ 同步至雲端中...', '');
      try {
        var res = await fetch('/v1/pet/proactive', {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + cfg.token,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            uid: cfg.uid,
            globalEnabled: Boolean(store.globalEnabled),
            timezone: getClientTimeZone(),
            rules: store.rules
          })
        });
        if (!res.ok) {
          setProactiveSyncStatus('⚠️ 雲端同步失敗 (' + res.status + ')', 'err');
          return false;
        }
        var data = await res.json();
        if (data && data.ok && Array.isArray(data.rules)) {
          applyCloudProactiveData(data);
          setProactiveSyncStatus('☁️ 已同步至雲端', 'ok');
          return true;
        }
        setProactiveSyncStatus('⚠️ 雲端同步異常', 'err');
      } catch (e) {
        setProactiveSyncStatus('⚠️ 雲端同步失敗', 'err');
      }
      return false;
    }

    function getOrCreateAlarmAudioCtx() {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!alarmAudioCtx) {
        try {
          alarmAudioCtx = new AudioCtx();
        } catch (e) {
          return null;
        }
      }
      return alarmAudioCtx;
    }

    function unlockAlarmAudio() {
      var ctx = getOrCreateAlarmAudioCtx();
      if (!ctx) return;
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        try {
          ctx.resume().catch(function () {});
        } catch (e) {
          // ignore resume error
        }
      }
    }

    function stopAlarmSound() {
      if (alarmLoopTimer) {
        clearInterval(alarmLoopTimer);
        alarmLoopTimer = null;
      }
      if (alarmAutoStopTimer) {
        clearTimeout(alarmAutoStopTimer);
        alarmAutoStopTimer = null;
      }
      for (var i = 0; i < activeAlarmNodes.length; i++) {
        var entry = activeAlarmNodes[i];
        try {
          if (entry && entry.osc) entry.osc.stop();
        } catch (e) {}
        try {
          if (entry && entry.osc) entry.osc.disconnect();
        } catch (e) {}
        try {
          if (entry && entry.gain) entry.gain.disconnect();
        } catch (e) {}
      }
      activeAlarmNodes = [];
      isAlarmRinging = false;
      if (proactiveBubbleEl) {
        proactiveBubbleEl.classList.remove('alarm-ringing');
      }
      if (proactiveStopAlarmBtnEl) {
        proactiveStopAlarmBtnEl.style.display = 'none';
      }
    }

    function playAlarmChimeBurst(mode) {
      var ctx = getOrCreateAlarmAudioCtx();
      if (!ctx) return false;
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        try {
          ctx.resume().catch(function () {});
        } catch (e) {}
      }
      try {
        var now = ctx.currentTime + 0.02;
        var notes = mode === 'gentle'
          ? [
              { freq: 783.99, offset: 0, dur: 0.16, vol: 0.11, wave: 'sine' },
              { freq: 1046.5, offset: 0.18, dur: 0.28, vol: 0.12, wave: 'sine' }
            ]
          : [
              { freq: 880, offset: 0, dur: 0.13, vol: 0.16, wave: 'triangle' },
              { freq: 1174.66, offset: 0.14, dur: 0.13, vol: 0.17, wave: 'triangle' },
              { freq: 1318.51, offset: 0.28, dur: 0.15, vol: 0.18, wave: 'triangle' },
              { freq: 1760, offset: 0.45, dur: 0.26, vol: 0.18, wave: 'sine' },
              { freq: 1318.51, offset: 0.78, dur: 0.13, vol: 0.14, wave: 'triangle' },
              { freq: 1760, offset: 0.93, dur: 0.30, vol: 0.17, wave: 'sine' }
            ];

        for (var i = 0; i < notes.length; i++) {
          var n = notes[i];
          var osc = ctx.createOscillator();
          var gain = ctx.createGain();
          osc.type = n.wave;
          osc.frequency.setValueAtTime(n.freq, now + n.offset);
          gain.gain.setValueAtTime(0.0001, now + n.offset);
          gain.gain.exponentialRampToValueAtTime(n.vol, now + n.offset + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + n.offset + n.dur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + n.offset);
          osc.stop(now + n.offset + n.dur + 0.02);
          activeAlarmNodes.push({ osc: osc, gain: gain });
        }
        if (activeAlarmNodes.length > 36) {
          activeAlarmNodes = activeAlarmNodes.slice(-24);
        }
        return true;
      } catch (e) {
        return false;
      }
    }

    function startAlarmSound(rule, isTest) {
      var store = loadProactiveStore();
      if (!isTest && store.alarmSoundEnabled === false) {
        return;
      }
      stopAlarmSound();
      var stype = rule && rule.scheduleType ? rule.scheduleType : 'once';
      var isUrgentAlarm = isTest || stype === 'once' || stype === 'daily';
      var mode = isUrgentAlarm ? 'alarm' : 'gentle';
      playAlarmChimeBurst(mode);

      if (proactiveStopAlarmBtnEl && !isTest) {
        proactiveStopAlarmBtnEl.style.display = 'inline-block';
      }
      if (isUrgentAlarm) {
        isAlarmRinging = true;
        if (proactiveBubbleEl && !isTest) {
          proactiveBubbleEl.classList.add('alarm-ringing');
        }
        var repeatCount = 0;
        var maxRepeats = isTest ? 1 : 30;
        alarmLoopTimer = setInterval(function () {
          repeatCount += 1;
          if (repeatCount >= maxRepeats) {
            stopAlarmSound();
            return;
          }
          playAlarmChimeBurst(mode);
        }, 1800);
        alarmAutoStopTimer = setTimeout(function () {
          stopAlarmSound();
        }, isTest ? 4000 : 60000);
      } else {
        alarmAutoStopTimer = setTimeout(function () {
          if (!isAlarmRinging && proactiveStopAlarmBtnEl) {
            proactiveStopAlarmBtnEl.style.display = 'none';
          }
        }, 12000);
      }
    }

    async function requestNotificationPermissionIfAppropriate(forceAsk) {
      if (typeof window.Notification === 'undefined') return 'unsupported';
      var store = loadProactiveStore();
      if (window.Notification.permission === 'granted') {
        if (!store.sysNotifyExplicit && !store.sysNotifyEnabled) {
          store.sysNotifyEnabled = true;
          saveProactiveStore(store);
          if (proactiveModalEl && proactiveModalEl.classList.contains('open')) {
            renderProactivePanel();
          }
        }
        return 'granted';
      }
      if (window.Notification.permission === 'denied') {
        return 'denied';
      }
      if (!forceAsk && store.sysNotifyExplicit && !store.sysNotifyEnabled) {
        return 'skipped';
      }
      try {
        var perm = await window.Notification.requestPermission();
        store = loadProactiveStore();
        if (perm === 'granted') {
          store.sysNotifyEnabled = true;
          saveProactiveStore(store);
        } else if (forceAsk) {
          store.sysNotifyEnabled = false;
          saveProactiveStore(store);
        }
        if (proactiveModalEl && proactiveModalEl.classList.contains('open')) {
          renderProactivePanel();
        }
        return perm;
      } catch (e) {
        return 'error';
      }
    }

    function trySendSystemNotification(titleText, bodyText, opts) {
      var store = loadProactiveStore();
      var allowedByPreference = store.sysNotifyEnabled || (!store.sysNotifyExplicit);
      if (!allowedByPreference) return;
      if (typeof window.Notification === 'undefined') return;
      if (window.Notification.permission === 'granted') {
        try {
          var notif = new window.Notification(titleText, {
            body: bodyText,
            icon: '/stickers/happy.webp?v=1',
            tag: (opts && opts.tag) || 'pet-proactive',
            requireInteraction: Boolean(opts && opts.isAlarm)
          });
          notif.onclick = function () {
            try { window.focus(); } catch (e) {}
            stopAlarmSound();
            try { notif.close(); } catch (e) {}
          };
        } catch (e) {
          // ignore notification error
        }
      }
    }

    function loadUpgradeTrack() {
      try {
        var raw = localStorage.getItem(UPGRADE_TRACK_STORAGE_KEY);
        if (!raw) {
          return { tracking: false, lastStatus: 'idle', actionsUrl: '', prUrl: '', summary: '', startedAt: 0, reportedKeys: [] };
        }
        var parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') {
          return { tracking: false, lastStatus: 'idle', actionsUrl: '', prUrl: '', summary: '', startedAt: 0, reportedKeys: [] };
        }
        if (!Array.isArray(parsed.reportedKeys)) parsed.reportedKeys = [];
        return parsed;
      } catch (e) {
        return { tracking: false, lastStatus: 'idle', actionsUrl: '', prUrl: '', summary: '', startedAt: 0, reportedKeys: [] };
      }
    }

    function saveUpgradeTrack(track) {
      if (Array.isArray(track.reportedKeys) && track.reportedKeys.length > 20) {
        track.reportedKeys = track.reportedKeys.slice(-20);
      }
      localStorage.setItem(UPGRADE_TRACK_STORAGE_KEY, JSON.stringify(track));
    }

    function ensureUpgradeWatchTimer() {
      var track = loadUpgradeTrack();
      if (track.tracking && !upgradeWatchTimer) {
        upgradeWatchTimer = setInterval(function () {
          checkTrackedUpgradeProgress(false);
        }, 12000);
      } else if (!track.tracking && upgradeWatchTimer) {
        clearInterval(upgradeWatchTimer);
        upgradeWatchTimer = null;
      }
    }

    function buildUpgradeKey(runId, actionsUrl, startedAt, verdictOrConclusion) {
      var base = runId || actionsUrl || String(startedAt || 'latest');
      return base + ':' + (verdictOrConclusion || 'completed');
    }

    function emitUpgradeProactiveReport(opts) {
      var track = loadUpgradeTrack();
      var verdict = opts.verdict || (opts.isSuccess ? 'success' : 'failure');
      var reportKey = buildUpgradeKey(opts.runId, opts.actionsUrl, track.startedAt, verdict);
      if (track.reportedKeys.indexOf(reportKey) >= 0) {
        track.tracking = false;
        saveUpgradeTrack(track);
        ensureUpgradeWatchTimer();
        return false;
      }

      track.tracking = false;
      track.lastStatus = verdict === 'success' ? 'completed' : verdict;
      track.reportedKeys.push(reportKey);
      saveUpgradeTrack(track);
      ensureUpgradeWatchTimer();
      if (typeof window.refreshUpgradeStatusOnce === 'function') {
        window.refreshUpgradeStatusOnce();
      }

      var nl = String.fromCharCode(10);
      var isSuccess = Boolean(opts.isSuccess) && verdict === 'success';
      var isRejected = verdict === 'rejected';
      var titleText = isSuccess
        ? '🎉 自我升級完成通知'
        : (isRejected
          ? '🚫 自我升級被拒絕通知'
          : (verdict === 'cancelled'
            ? '⚠️ 自我升級已取消通知'
            : (verdict === 'timed_out' ? '⏱️ 自我升級逾時通知' : '❌ 自我升級失敗通知')));
      var iconChar = isSuccess ? '🎉' : (isRejected ? '🚫' : (verdict === 'timed_out' ? '⏱️' : '❌'));
      var lines = [];

      if (isSuccess) {
        lines.push('主人好消息！自我升級任務' + (opts.summary ? '「' + opts.summary + '」' : '') + '已通過 GitHub Actions 驗證（completed / success）並部署上線囉！✨');
        if (opts.prUrl) lines.push('PR 連結：' + opts.prUrl);
        if (opts.actionsUrl) lines.push('Actions 日誌：' + opts.actionsUrl);
      } else {
        if (isRejected) {
          lines.push('主人注意：自我升級任務' + (opts.summary ? '「' + opts.summary + '」' : '') + '已被安全閘門拒絕（rejected），不可修改受保護的核心模組。');
        } else {
          lines.push('主人注意：自我升級任務' + (opts.summary ? '「' + opts.summary + '」' : '') + '未能成功（狀態：' + verdict + ' / 結論：' + (opts.conclusion || verdict) + '）。');
        }
        if (opts.failedSteps && opts.failedSteps.length > 0) {
          lines.push('失敗步驟：' + opts.failedSteps.join('；'));
        }
        if (opts.annotations && opts.annotations.length > 0) {
          lines.push('Annotations 摘要：' + opts.annotations.slice(0, 3).join(' | '));
        }
        if (opts.reason) {
          lines.push((isRejected ? '拒絕原因：' : '失敗原因：') + opts.reason);
        }
        if (opts.actionsUrl) {
          lines.push('Actions 連結：' + opts.actionsUrl);
        }
      }

      var fullMsg = lines.join(nl);
      activeBubbleRule = { title: titleText, message: fullMsg };
      proactiveBubbleIconEl.textContent = iconChar;
      proactiveBubbleTitleEl.textContent = titleText;
      proactiveBubbleTextEl.textContent = fullMsg;
      proactiveBubbleEl.classList.add('show');
      setPetMood(isSuccess ? 'happy' : 'caring');
      triggerAvatarBounce();
      trySendSystemNotification(titleText, fullMsg);

      var nowTs = Date.now();
      var metaLabel = '主動回報 · 自我升級' + (isSuccess ? '成功' : (isRejected ? '被拒絕' : '失敗'));
      var log = loadLocalLog();
      log.push({ role: 'bot', text: fullMsg, meta: metaLabel, time: nowTs });
      saveLocalLog(log);
      renderMessage('bot', fullMsg, metaLabel, nowTs);
      return true;
    }

    window.onSelfUpgradeTriggered = function (promptText) {
      var track = loadUpgradeTrack();
      track.tracking = true;
      track.lastStatus = 'running';
      track.actionsUrl = '';
      track.prUrl = '';
      track.summary = (promptText || '').trim().slice(0, 40);
      track.startedAt = Date.now();
      saveUpgradeTrack(track);
      ensureUpgradeWatchTimer();
      if (typeof window.notifyUpgradeStartedUI === 'function') {
        window.notifyUpgradeStartedUI();
      }
      setTimeout(function () {
        checkTrackedUpgradeProgress(true);
      }, 4500);
    };

    window.syncUpgradeTrackingFromStatus = function (st) {
      if (!st || typeof st !== 'object' || st.status === 'idle') return;
      var track = loadUpgradeTrack();
      if (st.actions_url) track.actionsUrl = st.actions_url;
      if (st.pr_url) track.prUrl = st.pr_url;
      if (st.summary && !track.summary) track.summary = st.summary;
      var s = String(st.status || '').toLowerCase();
      if (s === 'running' || s === 'in_progress' || s === 'queued' || s === 'waiting' || s === 'pending' || s === 'pr_created') {
        var parsed = parseGitHubRunTarget(track.actionsUrl);
        var doneKeys = ['success', 'failure', 'rejected', 'cancelled', 'timed_out'];
        var alreadyDone = doneKeys.some(function (k) {
          return track.reportedKeys.indexOf(buildUpgradeKey(parsed.runId, track.actionsUrl, track.startedAt, k)) >= 0;
        });
        if (!alreadyDone) {
          track.tracking = true;
          track.lastStatus = st.status;
          if (!track.startedAt) track.startedAt = Date.now();
        }
      }
      saveUpgradeTrack(track);
      ensureUpgradeWatchTimer();
    };

    async function checkTrackedUpgradeProgress(forceCheck) {
      var cfg = getConfig();
      if (!cfg.token || isCheckingUpgradeTrack) return false;
      var track = loadUpgradeTrack();
      if (!track.tracking && !forceCheck) {
        return false;
      }
      isCheckingUpgradeTrack = true;
      try {
        var res = await fetch('/v1/pet/upgrade/status?uid=' + encodeURIComponent(cfg.uid), {
          headers: { 'Authorization': 'Bearer ' + cfg.token }
        });
        if (!res.ok) return false;
        var st = await res.json();
        if (!st || st.status === 'idle') return false;

        track = loadUpgradeTrack();
        if (st.actions_url) track.actionsUrl = st.actions_url;
        if (st.pr_url) track.prUrl = st.pr_url;
        if (st.summary && !track.summary) track.summary = st.summary;

        var s = String(st.status || '').toLowerCase();
        if (s === 'running' || s === 'in_progress' || s === 'queued' || s === 'waiting' || s === 'pending' || s === 'pr_created') {
          var activeParsed = parseGitHubRunTarget(track.actionsUrl);
          var terminalKeys = ['success', 'failure', 'rejected', 'cancelled', 'timed_out'];
          var hasReported = terminalKeys.some(function (k) {
            return track.reportedKeys.indexOf(buildUpgradeKey(activeParsed.runId, track.actionsUrl, track.startedAt, k)) >= 0;
          });
          if (!hasReported) {
            track.tracking = true;
            track.lastStatus = st.status;
            if (!track.startedAt) track.startedAt = Date.now();
            saveUpgradeTrack(track);
            ensureUpgradeWatchTimer();
          }
        }

        if (!track.tracking) return false;

        var rawGhInfo = track.actionsUrl ? await window.fetchGitHubRunSummaryCached(track.actionsUrl, Boolean(forceCheck)) : null;
        var validGh = getValidGhForState(st, rawGhInfo);
        var v = resolveUpgradeVerdict(st, validGh);

        if (v.isActive) {
          if (validGh && validGh.status && validGh.status !== 'completed') {
            track.lastStatus = validGh.status;
            saveUpgradeTrack(track);
          }
          return false;
        }

        var reasonText = '';
        if (!v.isSuccess) {
          if (st.error) {
            reasonText = st.error;
          } else if (validGh && Array.isArray(validGh.annotations) && validGh.annotations.length > 0) {
            reasonText = validGh.annotations[0];
          } else if (st.is_stale && v.verdict === 'timed_out') {
            reasonText = '升級任務超過 20 分鐘無心跳更新';
          } else if (Array.isArray(st.logs) && st.logs.length > 0 && s !== 'running') {
            reasonText = st.logs[st.logs.length - 1];
          } else if (st.step && s !== 'running') {
            reasonText = '停在步驟：' + st.step;
          }
        }

        return emitUpgradeProactiveReport({
          verdict: v.verdict,
          isSuccess: v.isSuccess,
          runId: (validGh && validGh.id) || parseGitHubRunTarget(track.actionsUrl).runId || '',
          conclusion: v.conclusion || v.verdict,
          actionsUrl: (validGh && validGh.htmlUrl) || track.actionsUrl,
          prUrl: track.prUrl,
          summary: st.summary || track.summary || (validGh && validGh.displayTitle) || '',
          failedSteps: (validGh && validGh.failedSteps) || [],
          annotations: (validGh && validGh.annotations) || [],
          reason: reasonText
        });
      } catch (e) {
        return false;
      } finally {
        isCheckingUpgradeTrack = false;
      }
    }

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
      var track = loadUpgradeTrack();
      var trackLabel = track.tracking ? ' ｜ 🔄 自我升級追蹤中' : '';
      proactiveIdleInfoEl.textContent = '目前閒置約 ' + idleMin + ' 分鐘 ｜ 共 ' + store.rules.length + ' 筆排程' + trackLabel;
      proactiveRuleListEl.innerHTML = '';

      if (store.rules.length === 0) {
        var emptyEl = document.createElement('div');
        emptyEl.style.fontSize = '12px';
        emptyEl.style.color = '#8c96b2';
        emptyEl.style.padding = '8px';
        emptyEl.textContent = '目前尚無排程，可由上方表單新增。';
        proactiveRuleListEl.appendChild(emptyEl);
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
        delBtn.className = 'btn-sm danger';
        delBtn.textContent = '刪除';
        delBtn.onclick = function () {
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

    async function resolveProactiveMessageText(rule) {
      var fallbackMsg = rule.message || '主人～記得休息一下喝口水喔！🐾';
      if (!rule.aiGenerated) {
        return { text: fallbackMsg, aiUsed: false };
      }
      var cfg = getConfig();
      if (!cfg.token) {
        return { text: fallbackMsg, aiUsed: false };
      }
      try {
        var prompt = '【主動關懷觸發】請根據主題「' + (rule.title || '日常關懷') + '」與參考提示「' + fallbackMsg + '」，以桌寵溫暖可愛的語氣，即時隨機生成一句自然且不重複的繁體中文關懷句子（約 20～60 字，請直接輸出那句給主人的關懷話語，不要加引號或其他解釋）。';
        var data = await sendInteractionRequest(prompt, '主動關懷 AI 隨機生成');
        if (data && !data.error && typeof data.reply === 'string' && data.reply.trim().length > 0) {
          if (data.pet_state) {
            if (data.pet_state.last_active_at) {
              lastSyncedActiveAt = data.pet_state.last_active_at;
            }
            if (typeof window.syncPetStatsFromBackend === 'function') {
              window.syncPetStatsFromBackend(data.pet_state.affection, data.pet_state.energy);
            }
          }
          var aiReplyText = data.reply.trim();
          if (typeof window.rememberServerBotMessage === 'function') {
            window.rememberServerBotMessage(aiReplyText, null, Date.now());
          }
          return { text: aiReplyText, aiUsed: true };
        }
      } catch (e) {
        // AI 生成失敗時自動退回原本設定的 message
      }
      return { text: fallbackMsg, aiUsed: false };
    }

    function showProactiveNotification(rule, displayMessage, aiUsed) {
      var finalMsg = displayMessage || rule.message || '';
      var isOnceAlarm = rule.scheduleType === 'once';
      var titlePrefix = isOnceAlarm ? '⏰ ' : '🔔 ';
      var titleText = titlePrefix + (rule.title || '主動關懷提醒') + (rule.aiGenerated ? ' · ✨ AI 隨機生成' : '');
      activeBubbleRule = rule;
      proactiveBubbleIconEl.textContent = rule.icon || (isOnceAlarm ? '⏰' : (rule.aiGenerated ? '✨' : '🐾'));
      proactiveBubbleTitleEl.textContent = titleText;
      proactiveBubbleTextEl.textContent = finalMsg;
      proactiveBubbleEl.classList.add('show');
      setPetMood('caring');
      triggerAvatarBounce();
      startAlarmSound(rule, false);
      trySendSystemNotification(titleText, finalMsg, {
        tag: 'pet-proactive-' + (rule.id || 'alarm'),
        isAlarm: isOnceAlarm || rule.scheduleType === 'daily'
      });

      var nowTs = Date.now();
      var metaLabel = (isOnceAlarm ? '鬧鐘提醒 · ' : '主動關懷 · ') + formatScheduleBadge(rule);
      if (rule.aiGenerated) {
        metaLabel += aiUsed ? ' · ✨ AI 隨機生成' : ' · 備用訊息';
      }
      var log = loadLocalLog();
      log.push({ role: 'bot', text: finalMsg, meta: metaLabel, time: nowTs });
      saveLocalLog(log);
      renderMessage('bot', finalMsg, metaLabel, nowTs);
      window.dispatchEvent(new CustomEvent('pet:proactive-bubble-shown', {
        detail: { rule: rule, message: finalMsg, aiUsed: Boolean(aiUsed) }
      }));
    }

    async function triggerProactiveRule(rule, forceTrigger) {
      if (!forceTrigger && hasRecentlyTriggeredProactiveRule(rule)) {
        return;
      }
      markProactiveRuleTriggered(rule);
      if (!rule.aiGenerated) {
        showProactiveNotification(rule, rule.message, false);
        return;
      }
      if (isGeneratingProactiveAi) return;
      isGeneratingProactiveAi = true;
      try {
        var result = await resolveProactiveMessageText(rule);
        showProactiveNotification(rule, result.text, result.aiUsed);
      } finally {
        isGeneratingProactiveAi = false;
      }
    }

    async function claimProactiveRuleOnCloud(ruleId, suppressRuleIds, forceTriggerFirst) {
      var cfg = getConfig();
      if (!cfg.token) {
        return { ok: true, claimed: true, offline: true };
      }
      try {
        var res = await fetch('/v1/pet/proactive/claim', {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + cfg.token,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            uid: cfg.uid,
            ruleId: ruleId,
            suppressRuleIds: Array.isArray(suppressRuleIds) ? suppressRuleIds : [],
            timezone: getClientTimeZone(),
            force: Boolean(forceTriggerFirst)
          })
        });
        if (!res.ok) {
          return { ok: false, claimed: false };
        }
        var data = await res.json();
        if (data && data.ok && Array.isArray(data.rules)) {
          applyCloudProactiveData(data);
        }
        return {
          ok: Boolean(data && data.ok),
          claimed: Boolean(data && data.claimed),
          rule: data && Array.isArray(data.rules)
            ? data.rules.find(function (r) { return r.id === ruleId; })
            : null
        };
      } catch (e) {
        return { ok: false, claimed: false };
      }
    }

    async function checkDueProactiveRules(forceTriggerFirst) {
      checkTrackedUpgradeProgress(Boolean(forceTriggerFirst));
      if (isCheckingDueRules && !forceTriggerFirst) return false;
      if (isGeneratingProactiveAi && !forceTriggerFirst) return false;
      isCheckingDueRules = true;
      try {
        var store = loadProactiveStore();
        if (!store.globalEnabled) return false;

        var now = new Date();
        var nowMs = now.getTime();
        var nowIso = now.toISOString();
        var todayStr = getLocalTodayDateStr();
        var nowMinutes = now.getHours() * 60 + now.getMinutes();
        var idleMinutes = (nowMs - lastUserActivityAt) / 60000;

        var inGlobalCooldown = false;
        if (!forceTriggerFirst) {
          var GLOBAL_COOLDOWN_MS = 3 * 60 * 1000;
          for (var c = 0; c < store.rules.length; c++) {
            var prevAt = store.rules[c] && store.rules[c].lastTriggeredAt;
            if (prevAt) {
              var prevMs = Date.parse(prevAt);
              if (!isNaN(prevMs) && nowMs - prevMs >= 0 && nowMs - prevMs < GLOBAL_COOLDOWN_MS) {
                inGlobalCooldown = true;
                break;
              }
            }
          }
        }

        var dueOnceRules = [];
        var dueOtherRules = [];

        for (var i = 0; i < store.rules.length; i++) {
          var rule = store.rules[i];
          if (!rule.enabled) continue;

          if (forceTriggerFirst) {
            dueOnceRules.push(rule);
            break;
          }

          if (rule.scheduleType === 'once') {
            if (!rule.lastTriggeredAt && !rule.completedAt) {
              var onceTargetMin = parseClientTimeMinutes(rule.time);
              var ruleDate = rule.date || todayStr;
              if (todayStr > ruleDate || (todayStr === ruleDate && nowMinutes >= onceTargetMin)) {
                dueOnceRules.push(rule);
              }
            }
            continue;
          }

          if (inGlobalCooldown) continue;

          if (rule.scheduleType === 'daily') {
            var targetMin = parseClientTimeMinutes(rule.time);
            var diff = nowMinutes - targetMin;
            var lastDateStr = '';
            if (rule.lastTriggeredAt) {
              var ld = new Date(rule.lastTriggeredAt);
              if (!isNaN(ld.getTime())) {
                lastDateStr = ld.getFullYear() + '-' + String(ld.getMonth() + 1).padStart(2, '0') + '-' + String(ld.getDate()).padStart(2, '0');
              }
            }
            if (diff >= 0 && diff <= 120 && lastDateStr !== todayStr) {
              dueOtherRules.push(rule);
            }
          } else if (rule.scheduleType === 'interval') {
            var intervalMs = (rule.intervalMinutes || 60) * 60000;
            var refMs = Date.parse(rule.lastTriggeredAt || rule.createdAt || nowIso);
            if (!isNaN(refMs) && (nowMs - refMs >= intervalMs)) {
              dueOtherRules.push(rule);
            }
          } else if (rule.scheduleType === 'idle') {
            var needIdle = rule.intervalMinutes || 120;
            var lastTrigMs = rule.lastTriggeredAt ? Date.parse(rule.lastTriggeredAt) : 0;
            var cooldownOk = !lastTrigMs || isNaN(lastTrigMs) || (nowMs - lastTrigMs >= needIdle * 60000);
            if (idleMinutes >= needIdle && cooldownOk) {
              dueOtherRules.push(rule);
            }
          }
        }

        var dueRules = dueOnceRules.concat(dueOtherRules);
        if (dueRules.length === 0) return false;

        var triggeredRule = dueRules[0];
        var suppressRuleIds = dueRules
          .slice(1)
          .filter(function (r) { return r.scheduleType !== 'once'; })
          .map(function (r) { return r.id; });

        var claimRes = await claimProactiveRuleOnCloud(triggeredRule.id, suppressRuleIds, forceTriggerFirst);
        if (!claimRes.claimed) {
          return false;
        }
        if (claimRes.offline) {
          dueRules.forEach(function (r) {
            if (r.id === triggeredRule.id || r.scheduleType !== 'once') {
              r.lastTriggeredAt = nowIso;
            }
            if (r.id === triggeredRule.id && r.scheduleType === 'once') {
              r.completedAt = nowIso;
              r.enabled = false;
            }
          });
          saveProactiveStore(store);
        } else if (claimRes.rule) {
          triggeredRule = claimRes.rule;
        }
        await triggerProactiveRule(triggeredRule, Boolean(forceTriggerFirst));
        if (dueOnceRules.length > 1 && !forceTriggerFirst) {
          setTimeout(function () {
            checkDueProactiveRules(false);
          }, 3500);
        }
        return true;
      } finally {
        isCheckingDueRules = false;
      }
    }

    ruleTypeSelectEl.onchange = syncRuleTypeInputVisibility;

    document.getElementById('proactiveBtn').onclick = function () {
      unlockAlarmAudio();
      requestNotificationPermissionIfAppropriate(false);
      renderProactivePanel();
      proactiveModalEl.classList.add('open');
      fetchProactiveFromCloud(false);
    };

    document.getElementById('closeProactiveModalBtn').onclick = function () {
      resetProactiveForm();
      proactiveModalEl.classList.remove('open');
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
      proactiveModalEl.classList.remove('open');
    };

    document.getElementById('syncProactiveCloudBtn').onclick = async function () {
      var cfg = getConfig();
      if (!cfg.token) {
        proactiveModalEl.classList.remove('open');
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
    window.addEventListener('pet:proactive-rules-updated', function () {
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
    ensureUpgradeWatchTimer();
    fetchProactiveFromCloud(true);
    setTimeout(function () {
      checkTrackedUpgradeProgress(true);
    }, 2500);
    setInterval(function () {
      checkDueProactiveRules(false);
    }, 30000);
