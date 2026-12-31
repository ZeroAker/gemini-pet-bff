// 核心設定、跨模組事件常數、DOM 錨點參考、平台／儲存／情緒基礎函式。
// 依賴順序：core 最先執行（位於 desktop-adapter*.js 之後、其他 core-*.js 之前）。
// ==================== [CONFIG] ====================
    // Mirrors src/ui/ui-events.ts (UI_EVENTS) for concatenated <script id="ui-script">
    var PET_UI_EVENTS = {
      PET_STATE_UPDATED: 'pet:state-updated',
      PROACTIVE_BUBBLE_SHOWN: 'pet:proactive-bubble-shown',
      PROACTIVE_RULES_UPDATED: 'pet:proactive-rules-updated',
      CARE_ACTION_COMPLETED: 'pet:care-action-completed'
    };

    var MOOD_STICKER_MAP = {
      idle: '/stickers/happy.webp?v=1',
      happy: '/stickers/happy.webp?v=1',
      thinking: '/stickers/thinking.webp?v=1',
      sleepy: '/stickers/sleep.webp?v=1',
      caring: '/stickers/caring.webp?v=1'
    };

    var EMOJI_CHAR_TO_MOOD = {
      '🐱': 'idle',
      '😸': 'happy',
      '🤔': 'thinking',
      '😪': 'sleepy',
      '🥰': 'caring'
    };

    var chatEl = document.getElementById('chat');
    var inputEl = document.getElementById('msgInput') || document.getElementById('input');
    var sendBtn = document.getElementById('sendBtn');
    var petEmojiEl = document.getElementById('petEmoji');
    var petStatsEl = document.getElementById('petStats');
    var petAffectionValEl = document.getElementById('petAffectionVal');
    var petAffectionFillEl = document.getElementById('petAffectionFill');
    var petEnergyValEl = document.getElementById('petEnergyVal');
    var petEnergyFillEl = document.getElementById('petEnergyFill');
    var petActivityBadgeEl = document.getElementById('petActivityBadge');
    var petActivityTextEl = document.getElementById('petActivityText');
    var petBoredomChipEl = document.getElementById('petBoredomChip');
    var petBoredomTextEl = document.getElementById('petBoredomText');
    var petBoredomFillEl = document.getElementById('petBoredomFill');
    var petStatusNoteEl = document.getElementById('petStatusNote');
    var quickPatBtnEl = document.getElementById('quickPatBtn');
    var quickFeedBtnEl = document.getElementById('quickFeedBtn');
    var quickSleepBtnEl = document.getElementById('quickSleepBtn');
    var quickRefreshBtnEl = document.getElementById('quickRefreshBtn');
    var modalEl = document.getElementById('settingsModal');
    var tokenInput = document.getElementById('tokenInput');
    var uidInput = document.getElementById('uidInput');
    var lastUserActivityAt = Date.now();
    var CARE_STORAGE_KEY = 'pet_care_game_store_v1';

    function markUserActivity() {
      lastUserActivityAt = Date.now();
    }

    function detectPlatform() {
      var ua = navigator.userAgent || '';
      if (/Mac/i.test(ua) && !/Android/i.test(ua)) return 'macos';
      if (/Windows/i.test(ua)) return 'windows';
      return 'android';
    }

    function isMobileTouchDevice() {
      var ua = navigator.userAgent || '';
      return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    }

    function getConfig() {
      var layerSetting = (window.DesktopAdapter && typeof window.DesktopAdapter.getWindowLayerSetting === 'function')
        ? window.DesktopAdapter.getWindowLayerSetting()
        : 'top';
      return {
        token: localStorage.getItem('pet_bff_token') || '',
        uid: localStorage.getItem('pet_user_id') || 'zero_main',
        windowLayer: layerSetting
      };
    }

    function loadLocalLog() {
      try {
        return JSON.parse(localStorage.getItem('pet_ui_log') || '[]');
      } catch (e) {
        return [];
      }
    }

    function saveLocalLog(list) {
      localStorage.setItem('pet_ui_log', JSON.stringify(list.slice(-50)));
    }

    function clampVal(num) {
      var n = parseInt(num, 10);
      if (isNaN(n)) return 0;
      return Math.max(0, Math.min(100, n));
    }

    function getMoodLabel(energy, affection) {
      if (energy >= 80 && affection >= 80) return '元氣滿滿・超級撒嬌';
      if (energy >= 70) return '活力充沛・心情愉快';
      if (energy >= 40) return '悠閒放鬆・期待互動';
      if (energy >= 20) return '肚子微餓・想吃點心';
      return '昏昏欲睡・急需補充能量';
    }

    function getMoodFromStats(energy, affection, fallbackMood) {
      if (fallbackMood && VALID_MOODS && VALID_MOODS.indexOf(String(fallbackMood).toLowerCase()) >= 0) {
        return String(fallbackMood).toLowerCase();
      }
      if (energy >= 80 && affection >= 80) return 'caring';
      if (energy >= 70) return 'happy';
      if (energy >= 40) return 'idle';
      if (energy >= 20) return 'thinking';
      return 'sleepy';
    }

    function getFallbackActivityText(energy, boredom) {
      if (energy < 35) return '趴喺鍵盤上面瞇眼抖緊氣';
      if (boredom >= 80) return '追緊雷射筆紅點狂奔解悶 🔴';
      if (boredom >= 50) return '趴喺鍵盤上面偷睇主人做緊咩 👀';
      if (boredom >= 24) return '追緊雷射筆、自己撲蝶仔玩 🦋';
      return '伸懶腰中，喺桌面四圍巡邏 🐾';
    }

    // ==================== [UI_RENDER] ====================
    var VALID_MOODS = ['idle', 'happy', 'thinking', 'sleepy', 'caring', 'crashed'];

    function normalizeMood(mood) {
      if (mood && EMOJI_CHAR_TO_MOOD[mood]) {
        return EMOJI_CHAR_TO_MOOD[mood];
      }
      var m = String(mood || '').toLowerCase();
      return VALID_MOODS.indexOf(m) >= 0 ? m : 'idle';
    }

    function resolveMoodStickerUrl(moodOrUrl) {
      if (!moodOrUrl) return MOOD_STICKER_MAP.idle;
      var raw = String(moodOrUrl).trim();
      if (raw.indexOf('/stickers/') === 0) return raw;
      var m = normalizeMood(raw);
      return MOOD_STICKER_MAP[m] || MOOD_STICKER_MAP.idle;
    }

    function renderMoodStickerInto(containerEl, moodOrUrl, imgClassName) {
      if (!containerEl) return null;
      var stickerUrl = resolveMoodStickerUrl(moodOrUrl);
      var m = normalizeMood(moodOrUrl);
      var existingImg = containerEl.querySelector('img.mood-sticker-img');
      if (!existingImg) {
        containerEl.textContent = '';
        existingImg = document.createElement('img');
        existingImg.className = 'mood-sticker-img' + (imgClassName ? ' ' + imgClassName : '');
        existingImg.draggable = false;
        containerEl.appendChild(existingImg);
      } else if (imgClassName && !existingImg.classList.contains(imgClassName)) {
        existingImg.classList.add(imgClassName);
      }
      if (existingImg.getAttribute('src') !== stickerUrl) {
        existingImg.src = stickerUrl;
      }
      existingImg.alt = m;
      existingImg.setAttribute('data-mood', m);
      return existingImg;
    }

    window.resolveMoodStickerUrl = resolveMoodStickerUrl;
    window.renderMoodStickerInto = renderMoodStickerInto;

    function loadCareLocalStore() {
      try {
        var raw = localStorage.getItem(CARE_STORAGE_KEY);
        if (!raw) {
          return { energy: 75, affection: 60, boredom: 0, mood: 'idle', activity: '伸懶腰中，喺桌面四圍巡邏 🐾', statusNote: '', lastFedAt: 0 };
        }
        var parsed = JSON.parse(raw);
        var energyVal = clampVal(parsed.energy !== undefined ? parsed.energy : 75);
        var affectionVal = clampVal(parsed.affection !== undefined ? parsed.affection : 60);
        var boredomVal = clampVal(parsed.boredom !== undefined ? parsed.boredom : 0);
        var moodVal = normalizeMood(parsed.mood || 'idle');
        var activityVal = (typeof parsed.activity === 'string' && parsed.activity.trim())
          ? parsed.activity.trim()
          : getFallbackActivityText(energyVal, boredomVal);
        var noteVal = (typeof parsed.statusNote === 'string') ? parsed.statusNote : '';
        return {
          energy: energyVal,
          affection: affectionVal,
          boredom: boredomVal,
          mood: moodVal,
          activity: activityVal,
          statusNote: noteVal,
          lastFedAt: parsed.lastFedAt || 0
        };
      } catch (e) {
        return { energy: 75, affection: 60, boredom: 0, mood: 'idle', activity: '伸懶腰中，喺桌面四圍巡邏 🐾', statusNote: '', lastFedAt: 0 };
      }
    }

    function saveCareLocalStore(st) {
      localStorage.setItem(CARE_STORAGE_KEY, JSON.stringify(st));
    }

    function setPetMood(mood) {
      var m = normalizeMood(mood);
      if (petEmojiEl) {
        renderMoodStickerInto(petEmojiEl, m, 'avatar-sticker-img');
        petEmojiEl.setAttribute('data-mood', m);
        VALID_MOODS.forEach(function (k) {
          petEmojiEl.classList.remove('mood-' + k);
        });
        petEmojiEl.classList.add('mood-' + m);
      }
      if (window.DesktopAdapter && typeof window.DesktopAdapter.setMood === 'function') {
        window.DesktopAdapter.setMood(m);
      }
    }
