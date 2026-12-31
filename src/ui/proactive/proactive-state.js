// 主動關懷 DOM 錨點、排程狀態／去重、日期時間正規化、LocalStorage 與雲端 /v1/pet/proactive 同步。
// 依賴順序：proactive 模組首檔（位於 core 之後）。
// ==================== [PROACTIVE_MESSAGES] ====================
    var PROACTIVE_STORAGE_KEY = 'pet_proactive_store_v1';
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

