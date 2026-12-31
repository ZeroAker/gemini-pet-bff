// Web Audio 提示音／鬧鐘音效解鎖與循環播放，以及瀏覽器 Notification 權限與系統通知派送。
// 依賴順序：proactive-state.js 之後。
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
        proactiveBubbleEl.setAttribute('role', 'status');
        proactiveBubbleEl.setAttribute('aria-live', 'polite');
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
          proactiveBubbleEl.setAttribute('role', 'alert');
          proactiveBubbleEl.setAttribute('aria-live', 'assertive');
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

