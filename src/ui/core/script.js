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

    var PetUiA11y = (function () {
      var modalReturnFocusMap = new WeakMap();
      var confirmTimers = new WeakMap();
      var FOCUSABLE_SEL = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

      function isVisibleFocusable(el) {
        if (!el || typeof el.getBoundingClientRect !== 'function') return false;
        var rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return false;
        var st = window.getComputedStyle(el);
        return st.visibility !== 'hidden' && st.display !== 'none';
      }

      function getFocusableIn(container) {
        if (!container) return [];
        var nodes = container.querySelectorAll(FOCUSABLE_SEL);
        var list = [];
        for (var i = 0; i < nodes.length; i++) {
          if (isVisibleFocusable(nodes[i])) list.push(nodes[i]);
        }
        return list;
      }

      function openModal(modalNode, opts) {
        if (!modalNode) return;
        if (!modalNode.classList.contains('open')) {
          var prev = document.activeElement;
          if (prev && prev !== document.body && !modalNode.contains(prev)) {
            modalReturnFocusMap.set(modalNode, prev);
          }
          modalNode.classList.add('open');
        }
        setTimeout(function () {
          if (!modalNode.classList.contains('open')) return;
          if (opts && opts.focusEl && isVisibleFocusable(opts.focusEl)) {
            try { opts.focusEl.focus(); } catch (e) {}
            return;
          }
          var closeBtn = modalNode.querySelector('.modal-close-btn, .modal-close-min-btn');
          var focusables = getFocusableIn(modalNode);
          var target = closeBtn && isVisibleFocusable(closeBtn) ? closeBtn : focusables[0];
          if (target) {
            try { target.focus(); } catch (e) {}
          }
        }, 0);
      }

      function closeModal(modalNode) {
        if (!modalNode) return;
        modalNode.classList.remove('open');
        var returnEl = modalReturnFocusMap.get(modalNode);
        modalReturnFocusMap.delete(modalNode);
        if (returnEl && document.contains(returnEl) && typeof returnEl.focus === 'function') {
          try { returnEl.focus(); } catch (e) {}
        }
      }

      function handleTrapKeydown(e) {
        if (e.key !== 'Tab') return;
        var openModals = document.querySelectorAll('.modal.open');
        if (!openModals || openModals.length === 0) return;
        var topModal = openModals[openModals.length - 1];
        var focusables = getFocusableIn(topModal);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        var first = focusables[0];
        var last = focusables[focusables.length - 1];
        var active = document.activeElement;
        if (e.shiftKey) {
          if (!topModal.contains(active) || active === first) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!topModal.contains(active) || active === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }

      function bindTabGroup(tabs, activateFn) {
        if (!Array.isArray(tabs) || tabs.length === 0) return;
        tabs.forEach(function (tab, idx) {
          if (!tab) return;
          tab.addEventListener('keydown', function (e) {
            var nextIdx = -1;
            if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
            else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
            else if (e.key === 'Home') nextIdx = 0;
            else if (e.key === 'End') nextIdx = tabs.length - 1;
            if (nextIdx >= 0 && tabs[nextIdx]) {
              e.preventDefault();
              activateFn(nextIdx);
              try { tabs[nextIdx].focus(); } catch (err) {}
            }
          });
        });
      }

      function resetConfirmButton(btn, idleText) {
        if (!btn) return;
        var t = confirmTimers.get(btn);
        if (t) {
          clearTimeout(t);
          confirmTimers.delete(btn);
        }
        btn.removeAttribute('data-confirm-armed');
        btn.classList.remove('confirm-danger');
        if (typeof idleText === 'string') btn.textContent = idleText;
      }

      function consumeOrArmConfirm(btn, confirmText, idleText, timeoutMs) {
        if (!btn) return true;
        if (btn.getAttribute('data-confirm-armed') === '1') {
          resetConfirmButton(btn, idleText);
          return true;
        }
        btn.setAttribute('data-confirm-armed', '1');
        btn.classList.add('confirm-danger');
        btn.textContent = confirmText;
        var oldTimer = confirmTimers.get(btn);
        if (oldTimer) clearTimeout(oldTimer);
        var wait = typeof timeoutMs === 'number' ? timeoutMs : 3000;
        var timer = setTimeout(function () {
          resetConfirmButton(btn, idleText);
        }, wait);
        confirmTimers.set(btn, timer);
        return false;
      }

      return {
        openModal: openModal,
        closeModal: closeModal,
        handleTrapKeydown: handleTrapKeydown,
        bindTabGroup: bindTabGroup,
        consumeOrArmConfirm: consumeOrArmConfirm,
        resetConfirmButton: resetConfirmButton
      };
    })();
    window.PetUiA11y = PetUiA11y;

    var isInitialHistoryHydrating = false;

    function isProactiveTriggerPromptMessage(role, text) {
      if (role !== 'user') return false;
      var trimmed = typeof text === 'string' ? text.trim() : '';
      if (!trimmed) return false;
      if (trimmed.indexOf('【主動關懷觸發】') === 0 || trimmed.indexOf('[主動關懷觸發]') === 0) {
        return true;
      }
      if (trimmed.indexOf('【主動關懷觸發】') >= 0 && trimmed.indexOf('即時隨機生成') >= 0) {
        return true;
      }
      return false;
    }

    function filterChatHistoryItems(list) {
      if (!Array.isArray(list)) return [];
      return list.filter(function (item) {
        if (!item || typeof item !== 'object') return false;
        return !isProactiveTriggerPromptMessage(item.role, item.text);
      });
    }

    function triggerAvatarBounce() {
      if (petEmojiEl) {
        petEmojiEl.classList.add('bounce');
        setTimeout(function () {
          petEmojiEl.classList.remove('bounce');
        }, 520);
      }
    }

    function triggerQuickAvatarReaction(tempMoodOrSticker) {
      if (!petEmojiEl) return;
      if (tempMoodOrSticker) {
        setPetMood(tempMoodOrSticker);
      }
      petEmojiEl.classList.remove('quick-react');
      void petEmojiEl.offsetWidth;
      petEmojiEl.classList.add('quick-react');
      setTimeout(function () {
        petEmojiEl.classList.remove('quick-react');
      }, 560);
    }

    function getHongKongHour() {
      try {
        var hourStr = new Intl.DateTimeFormat('en-US', {
          timeZone: 'Asia/Hong_Kong',
          hour: '2-digit',
          hour12: false
        }).format(new Date());
        var parsed = parseInt(hourStr, 10);
        if (!isNaN(parsed)) return parsed % 24;
      } catch (e) {}
      return (new Date().getUTCHours() + 8) % 24;
    }

    function applyTimeBasedTheme() {
      var hkHour = getHongKongHour();
      document.body.classList.remove('theme-day', 'theme-dusk', 'theme-night');
      if (hkHour >= 7 && hkHour < 18) {
        document.body.classList.add('theme-day');
      } else if (hkHour >= 18 && hkHour < 23) {
        document.body.classList.add('theme-dusk');
      } else {
        document.body.classList.add('theme-night');
      }
    }

    function formatTime(ts) {
      if (!ts) return '';
      if (typeof ts === 'string' && ts.length === 5 && ts.charAt(2) === ':') {
        return ts;
      }
      var d = new Date(ts);
      if (isNaN(d.getTime())) return '';
      var hh = String(d.getHours()).padStart(2, '0');
      var mm = String(d.getMinutes()).padStart(2, '0');
      return hh + ':' + mm;
    }

    function buildStickerNode(stickerObj) {
      var box = document.createElement('div');
      box.className = 'sticker-standalone';
      var img = document.createElement('img');
      img.className = 'chat-sticker-img';
      img.src = stickerObj.url;
      img.alt = stickerObj.label || stickerObj.id || '貼圖';
      img.loading = 'lazy';
      img.onerror = function () {
        var badge = document.createElement('div');
        badge.className = 'chat-sticker-fallback';
        badge.textContent = '[🎭 ' + (stickerObj.label || stickerObj.id || '貼圖') + ']';
        if (img.parentNode) {
          img.parentNode.replaceChild(badge, img);
        }
      };
      box.appendChild(img);
      return box;
    }

    function escapeHTML(raw) {
      return String(raw === undefined || raw === null ? '' : raw)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function renderMarkdownSafe(rawText) {
      if (!rawText) return '';
      var escaped = escapeHTML(rawText);
      var LF = String.fromCharCode(10);
      var CR = String.fromCharCode(13);
      var BT = String.fromCharCode(96);

      escaped = escaped.split(CR + LF).join(LF).split(CR).join(LF);

      var blockCodeStore = [];
      var inlineCodeStore = [];

      var fenceToken = BT + BT + BT;
      if (escaped.indexOf(fenceToken) >= 0) {
        var fenceParts = escaped.split(fenceToken);
        if (fenceParts.length >= 3) {
          var rebuilt = [];
          for (var fi = 0; fi < fenceParts.length; fi++) {
            if (fi % 2 === 1 && fi < fenceParts.length - 1) {
              var rawBlock = fenceParts[fi];
              var firstLf = rawBlock.indexOf(LF);
              if (firstLf >= 0) {
                var firstLine = rawBlock.slice(0, firstLf).trim();
                if (/^[a-zA-Z0-9_+-]{1,20}$/.test(firstLine)) {
                  rawBlock = rawBlock.slice(firstLf + 1);
                }
              }
              while (rawBlock.indexOf(LF) === 0) {
                rawBlock = rawBlock.slice(1);
              }
              while (rawBlock.length > 0 && rawBlock.charAt(rawBlock.length - 1) === LF) {
                rawBlock = rawBlock.slice(0, -1);
              }
              var bIdx = blockCodeStore.length;
              blockCodeStore.push('<pre class="md-code-block"><code>' + rawBlock + '</code></pre>');
              var prevStr = rebuilt.length > 0 ? rebuilt[rebuilt.length - 1] : '';
              var needLeadLf = prevStr.length > 0 && prevStr.charAt(prevStr.length - 1) !== LF;
              var nextStr = fenceParts[fi + 1] || '';
              var needTrailLf = nextStr.length > 0 && nextStr.charAt(0) !== LF;
              rebuilt.push((needLeadLf ? LF : '') + '@@MD_BLOCK_CODE_' + bIdx + '@@' + (needTrailLf ? LF : ''));
            } else if (fi % 2 === 1 && fi === fenceParts.length - 1) {
              rebuilt[rebuilt.length - 1] = rebuilt[rebuilt.length - 1] + fenceToken + fenceParts[fi];
            } else {
              rebuilt.push(fenceParts[fi]);
            }
          }
          escaped = rebuilt.join('');
        }
      }

      var inlineCodeRe = new RegExp(BT + '([^' + BT + LF + ']+)' + BT, 'g');
      escaped = escaped.replace(inlineCodeRe, function (_, codeContent) {
        var cIdx = inlineCodeStore.length;
        inlineCodeStore.push('<code class="md-inline-code">' + codeContent + '</code>');
        return '@@MD_INLINE_CODE_' + cIdx + '@@';
      });

      var linkStore = [];
      function pushSafeLink(labelHtml, escapedHref) {
        var trimmedHref = String(escapedHref || '').trim();
        if (!/^https?:\/\/[^\s<>"]+$/i.test(trimmedHref)) {
          return labelHtml;
        }
        var lIdx = linkStore.length;
        linkStore.push(
          '<a class="md-link" href="' + trimmedHref + '" target="_blank" rel="noopener noreferrer">' + labelHtml + '</a>'
        );
        return '@@MD_LINK_' + lIdx + '@@';
      }

      escaped = escaped.replace(/\[([^\]\n]{1,140})\]\((https?:\/\/[^\s()<>"]{4,1200})\)/gi, function (_, label, href) {
        return pushSafeLink(label, href);
      });

      escaped = escaped.replace(/(^|[\s(（【「『：:])(https?:\/\/[^\s<>")\]）】」』，。！？；]{4,1200})/gi, function (_, lead, href) {
        var cleanHref = href.replace(/[.,!?;:]+$/, '');
        var trailing = href.slice(cleanHref.length);
        return lead + pushSafeLink(cleanHref, cleanHref) + trailing;
      });

      function formatInline(str) {
        var out = str;
        out = out.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
        out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
        out = out.replace(/\*([^ *][^*]*?[^ *]|[^ *])\*/g, '<em>$1</em>');
        out = out.replace(/@@MD_LINK_([0-9]+)@@/g, function (_, idxStr) {
          var idx = parseInt(idxStr, 10);
          return linkStore[idx] !== undefined ? linkStore[idx] : '';
        });
        out = out.replace(/@@MD_INLINE_CODE_([0-9]+)@@/g, function (_, idxStr) {
          var idx = parseInt(idxStr, 10);
          return inlineCodeStore[idx] !== undefined ? inlineCodeStore[idx] : '';
        });
        return out;
      }

      var lines = escaped.split(LF);
      var tokens = [];
      var listItems = [];

      function flushList() {
        if (listItems.length > 0) {
          tokens.push({
            type: 'block',
            html: '<ul class="md-list">' + listItems.join('') + '</ul>'
          });
          listItems = [];
        }
      }

      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        var trimmed = line.trim();

        var blockCodeMatch = trimmed.match(/^@@MD_BLOCK_CODE_([0-9]+)@@$/);
        if (blockCodeMatch) {
          flushList();
          var bIndex = parseInt(blockCodeMatch[1], 10);
          tokens.push({
            type: 'block',
            html: blockCodeStore[bIndex] || ''
          });
          continue;
        }

        if (/^[ \t]*---+[ \t]*$/.test(line)) {
          flushList();
          tokens.push({
            type: 'block',
            html: '<hr class="md-hr" />'
          });
          continue;
        }

        var headingMatch = line.match(/^[ \t]*(#{1,3})[ \t]+(.+)$/);
        if (headingMatch) {
          flushList();
          var hLevel = headingMatch[1].length;
          var hContent = formatInline(headingMatch[2].trim());
          tokens.push({
            type: 'block',
            html: '<h' + hLevel + ' class="md-heading md-h' + hLevel + '">' + hContent + '</h' + hLevel + '>'
          });
          continue;
        }

        var listMatch = line.match(/^[ \t]*[-*][ \t]+(.+)$/);
        if (listMatch) {
          listItems.push('<li class="md-list-item">' + formatInline(listMatch[1]) + '</li>');
          continue;
        }

        flushList();
        if (trimmed === '') {
          tokens.push({ type: 'empty', html: '' });
        } else {
          tokens.push({ type: 'text', html: formatInline(line) });
        }
      }
      flushList();

      var resultParts = [];
      var textBuffer = [];
      var hasPrevBlock = false;

      function flushTextBuffer(hasNextBlock) {
        if (textBuffer.length === 0) return;
        var startIdx = 0;
        var endIdx = textBuffer.length - 1;
        if (hasPrevBlock && startIdx <= endIdx && textBuffer[startIdx].type === 'empty') {
          startIdx++;
        }
        if (hasNextBlock && endIdx >= startIdx && textBuffer[endIdx].type === 'empty') {
          endIdx--;
        }
        if (startIdx <= endIdx) {
          var segs = [];
          for (var ti = startIdx; ti <= endIdx; ti++) {
            segs.push(textBuffer[ti].html);
          }
          resultParts.push(segs.join('<br />'));
        }
        textBuffer = [];
      }

      for (var k = 0; k < tokens.length; k++) {
        var tk = tokens[k];
        if (tk.type === 'block') {
          flushTextBuffer(true);
          resultParts.push(tk.html);
          hasPrevBlock = true;
        } else {
          textBuffer.push(tk);
        }
      }
      flushTextBuffer(false);

      return resultParts.join('');
    }

    var chatToastTimer = null;
    function showChatToast(msg) {
      if (!msg) return;
      var desktopBubbleEl = document.getElementById('desktopChatBubble');
      var isDesktopHost = Boolean(desktopBubbleEl && document.body.classList.contains('mode-desktop'));
      var hostEl = isDesktopHost ? desktopBubbleEl : document.body;
      var toastEl = document.getElementById('chatActionToast');
      if (!toastEl) {
        toastEl = document.createElement('div');
        toastEl.id = 'chatActionToast';
        toastEl.className = 'chat-action-toast';
        toastEl.setAttribute('role', 'status');
        toastEl.setAttribute('aria-live', 'polite');
        toastEl.setAttribute('aria-atomic', 'true');
      }
      if (toastEl.parentNode !== hostEl) {
        hostEl.appendChild(toastEl);
      }
      if (chatEl) {
        if (isDesktopHost) {
          var desktopBottomInset = Math.max(12, hostEl.clientHeight - (chatEl.offsetTop + chatEl.offsetHeight) + 12);
          toastEl.style.bottom = desktopBottomInset + 'px';
        } else {
          var chatRect = chatEl.getBoundingClientRect();
          var webBottomInset = Math.max(12, Math.round(window.innerHeight - chatRect.bottom + 12));
          toastEl.style.bottom = webBottomInset + 'px';
        }
      }
      toastEl.textContent = String(msg);
      toastEl.classList.add('show');
      if (chatToastTimer) clearTimeout(chatToastTimer);
      chatToastTimer = setTimeout(function () {
        toastEl.classList.remove('show');
      }, 1900);
    }

    function copyTextToClipboard(text) {
      var val = String(text || '');
      if (!val) return Promise.resolve(false);
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(val).then(function () { return true; }).catch(function () { return false; });
      }
      try {
        var ta = document.createElement('textarea');
        ta.value = val;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return Promise.resolve(Boolean(ok));
      } catch (e) {
        return Promise.resolve(false);
      }
    }

    function closeAllMsgDropdowns() {
      var openMenus = document.querySelectorAll('.msg-dropdown-menu');
      for (var i = 0; i < openMenus.length; i++) {
        openMenus[i].remove();
      }
      var openMsgs = document.querySelectorAll('.msg.menu-open');
      for (var j = 0; j < openMsgs.length; j++) {
        openMsgs[j].classList.remove('menu-open');
      }
    }

    function scrollToQuotedTarget(reactionId, msgTs) {
      if (!chatEl) return;
      var target = null;
      if (reactionId) {
        target = chatEl.querySelector('.msg[data-reaction-id="' + String(reactionId).replace(/"/g, '') + '"]');
      }
      if (!target && msgTs) {
        target = chatEl.querySelector('.msg[data-msg-ts="' + String(msgTs).replace(/"/g, '') + '"]');
      }
      if (!target) return;
      try {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (e) {
        target.scrollIntoView();
      }
      target.classList.remove('quote-highlight');
      void target.offsetWidth;
      target.classList.add('quote-highlight');
      setTimeout(function () {
        target.classList.remove('quote-highlight');
      }, 1700);
    }

    function attachBubbleDropdownMenu(wrap, bubble, itemMeta) {
      if (!wrap || !bubble || !itemMeta) return;
      var trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'msg-menu-trigger';
      trigger.title = '訊息選單';
      trigger.setAttribute('aria-label', '訊息選單');
      trigger.textContent = '⌄';

      trigger.addEventListener('click', function (e) {
        e.stopPropagation();
        var alreadyOpen = wrap.classList.contains('menu-open');
        closeAllMsgDropdowns();
        if (alreadyOpen) return;

        wrap.classList.add('menu-open');
        var menu = document.createElement('div');
        menu.className = 'msg-dropdown-menu';
        menu.addEventListener('click', function (ev) {
          ev.stopPropagation();
        });

        var addAction = function (label, handler) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'msg-dropdown-item';
          btn.textContent = label;
          btn.onclick = function () {
            closeAllMsgDropdowns();
            handler();
          };
          menu.appendChild(btn);
        };

        addAction('↩️ 回覆', function () {
          markUserActivity();
          if (itemMeta.kind === 'reaction' && itemMeta.reaction) {
            setPendingQuotedReaction(itemMeta.reaction);
          } else {
            setPendingQuotedMessage({
              role: itemMeta.role === 'user' ? 'user' : 'bot',
              text: itemMeta.text || '',
              ts: itemMeta.ts || Date.now()
            });
          }
        });

        if (itemMeta.text) {
          addAction('📋 複製文字', function () {
            copyTextToClipboard(itemMeta.text).then(function (ok) {
              showChatToast(ok ? '📋 已複製文字' : '⚠️ 複製失敗');
            });
          });
        }

        if (itemMeta.kind === 'reaction' && itemMeta.contextPanelEl) {
          var isCtxOpen = itemMeta.contextPanelEl.classList.contains('open');
          addAction(isCtxOpen ? '🙈 收起畫面摘要' : '🔍 睇畫面摘要', function () {
            itemMeta.contextPanelEl.classList.toggle('open');
          });
        }

        if (itemMeta.kind === 'message' && itemMeta.role === 'bot' && itemMeta.text && !sendBtn.disabled) {
          addAction('🔄 講清楚啲', function () {
            markUserActivity();
            setPendingQuotedMessage({
              role: 'bot',
              text: itemMeta.text,
              ts: itemMeta.ts || Date.now()
            });
            inputEl.value = '可以再講詳細啲，或者換個方式解釋下嗎？';
            sendMessage();
          });
        }

        bubble.appendChild(menu);
        if (chatEl) {
          var chatRect = chatEl.getBoundingClientRect();
          var triggerRect = trigger.getBoundingClientRect();
          var menuRect = menu.getBoundingClientRect();

          // 水平保護：預設靠右對齊 trigger (⌄)；若較窄的 bot 氣泡令選單超出 #chat 左邊界，改靠左對齊
          if (menuRect.left < chatRect.left + 8) {
            menu.classList.add('align-left');
            menuRect = menu.getBoundingClientRect();
            if (menuRect.right > chatRect.right - 8) {
              menu.classList.remove('align-left');
            }
          }

          // 垂直翻轉：以 trigger 實際位置（而非整個 bubble 底部）計算上下可用空間
          var spaceBelow = chatRect.bottom - triggerRect.bottom - 8;
          var spaceAbove = triggerRect.top - chatRect.top - 8;
          if (menuRect.height > spaceBelow && spaceAbove > spaceBelow) {
            menu.classList.add('flip-up');
          }
        }
      });

      bubble.appendChild(trigger);
    }

    function renderReactionInChat(rx) {
      if (!rx || typeof rx.reply !== 'string' || !rx.reply.trim()) return null;
      var rxId = String(rx.id || ('rx_' + (rx.ts || Date.now())));
      if (chatEl && chatEl.querySelector('.msg[data-reaction-id="' + rxId.replace(/"/g, '') + '"]')) {
        return null;
      }

      var wrap = document.createElement('div');
      wrap.className = 'msg bot reaction';
      wrap.setAttribute('data-reaction-id', rxId);
      if (rx.ts) wrap.setAttribute('data-msg-ts', String(rx.ts));

      var hasSticker = Boolean(rx.sticker && rx.sticker.url);
      if (hasSticker) {
        wrap.appendChild(buildStickerNode(rx.sticker));
      }

      var bubble = document.createElement('div');
      bubble.className = 'bubble';

      var headerEl = document.createElement('div');
      headerEl.className = 'reaction-bubble-header';
      var iconSpan = document.createElement('span');
      iconSpan.textContent = '👀 桌面反應';
      headerEl.appendChild(iconSpan);

      var tagSpan = document.createElement('span');
      tagSpan.className = 'reaction-bubble-tag';
      tagSpan.textContent = rx.app_identity || rx.app_title || '電腦畫面';
      headerEl.appendChild(tagSpan);

      if (rx.user_engaged) {
        var engSpan = document.createElement('span');
        engSpan.className = 'reaction-bubble-engaged';
        engSpan.textContent = '已回覆' + (rx.reply_count > 1 ? (' ×' + rx.reply_count) : '');
        headerEl.appendChild(engSpan);
      }
      bubble.appendChild(headerEl);

      var textEl = document.createElement('div');
      textEl.className = 'bubble-text';
      textEl.innerHTML = renderMarkdownSafe(rx.reply);
      bubble.appendChild(textEl);

      var contextPanel = null;
      var hasSummary = typeof rx.summary === 'string' && rx.summary.trim().length > 0;
      var kws = Array.isArray(rx.keywords) ? rx.keywords.filter(Boolean) : [];
      if (hasSummary || kws.length > 0) {
        contextPanel = document.createElement('div');
        contextPanel.className = 'reaction-context-panel';
        if (hasSummary) {
          var sumNode = document.createElement('div');
          sumNode.textContent = '畫面摘要：' + rx.summary.trim();
          contextPanel.appendChild(sumNode);
        }
        if (kws.length > 0) {
          var kwRow = document.createElement('div');
          kwRow.className = 'reaction-context-kws';
          kws.forEach(function (kw) {
            var pill = document.createElement('span');
            pill.className = 'reaction-context-kw';
            pill.textContent = '#' + kw;
            kwRow.appendChild(pill);
          });
          contextPanel.appendChild(kwRow);
        }
        bubble.appendChild(contextPanel);
      }

      var timeStr = formatTime(rx.ts);
      if (timeStr) {
        bubble.classList.add('has-time');
        var timeEl = document.createElement('div');
        timeEl.className = 'bubble-time';
        timeEl.textContent = timeStr;
        bubble.appendChild(timeEl);
      }

      attachBubbleDropdownMenu(wrap, bubble, {
        kind: 'reaction',
        role: 'bot',
        text: rx.reply,
        ts: rx.ts || Date.now(),
        reaction: rx,
        contextPanelEl: contextPanel
      });

      wrap.appendChild(bubble);
      chatEl.appendChild(wrap);
      return wrap;
    }

    function appendLiveReactionToChat(rx) {
      if (!rx || typeof rx.reply !== 'string' || !rx.reply.trim()) return;
      var rxId = String(rx.id || ('rx_' + (rx.ts || Date.now())));
      var existsInCache = cachedRecentReactions.some(function (item) { return item && item.id === rxId; });
      if (!existsInCache) {
        cachedRecentReactions.unshift({
          id: rxId,
          ts: Number(rx.ts) || Date.now(),
          source: rx.source || 'local',
          app_identity: rx.app_identity || rx.app_title || '電腦畫面',
          app_title: rx.app_title || '',
          summary: rx.summary || '',
          keywords: Array.isArray(rx.keywords) ? rx.keywords : [],
          reply: rx.reply.trim(),
          emotion: rx.emotion || 'caring',
          sticker: rx.sticker || null,
          user_engaged: false,
          reply_count: 0
        });
        if (cachedRecentReactions.length > 40) {
          cachedRecentReactions = cachedRecentReactions.slice(0, 40);
        }
      }
      var nearBottom = !chatEl || (chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < 120);
      var node = renderReactionInChat(rx);
      if (node && nearBottom && chatEl) {
        chatEl.scrollTop = chatEl.scrollHeight;
      }
    }
    window.appendLiveReactionToChat = appendLiveReactionToChat;

    function renderMessage(role, text, metaText, timestamp, stickerObj, quotedReaction, quotedMessage) {
      if (isProactiveTriggerPromptMessage(role, text)) {
        return null;
      }
      var wrap = document.createElement('div');
      wrap.className = 'msg ' + role;
      if (timestamp) {
        wrap.setAttribute('data-msg-ts', String(timestamp));
      }
      var hasText = typeof text === 'string' && text.length > 0;
      var hasSticker = Boolean(stickerObj && stickerObj.url);
      var hasQuotedRx = Boolean(quotedReaction && typeof quotedReaction.reply === 'string' && quotedReaction.reply.trim());
      var hasQuotedMsg = Boolean(!hasQuotedRx && quotedMessage && typeof quotedMessage.text === 'string' && quotedMessage.text.trim());
      var hasQuote = hasQuotedRx || hasQuotedMsg;
      var timeStr = formatTime(timestamp);

      if (hasSticker) {
        var stickerNode = buildStickerNode(stickerObj);
        if (!hasText && !hasQuote && timeStr) {
          var stTimeEl = document.createElement('div');
          stTimeEl.className = 'sticker-only-time';
          stTimeEl.textContent = timeStr;
          stickerNode.appendChild(stTimeEl);
        }
        wrap.appendChild(stickerNode);
      }

      if (hasText || hasQuote || !hasSticker) {
        var bubble = document.createElement('div');
        bubble.className = 'bubble';

        if (hasQuotedRx) {
          var quoteBox = document.createElement('div');
          quoteBox.className = 'bubble-quote-box clickable';
          var quoteMeta = document.createElement('div');
          quoteMeta.className = 'bubble-quote-meta';
          var quoteTimeStr = formatTime(quotedReaction.ts);
          var quoteApp = quotedReaction.app_identity || '桌面反應';
          quoteMeta.textContent = '↩️ ' + quoteApp + (quoteTimeStr ? (' · ' + quoteTimeStr) : '');
          var quoteReplyEl = document.createElement('div');
          quoteReplyEl.className = 'bubble-quote-reply';
          quoteReplyEl.textContent = quotedReaction.reply;
          quoteBox.appendChild(quoteMeta);
          quoteBox.appendChild(quoteReplyEl);
          quoteBox.onclick = function () {
            scrollToQuotedTarget(quotedReaction.id, quotedReaction.ts);
          };
          bubble.appendChild(quoteBox);
        } else if (hasQuotedMsg) {
          var msgQuoteBox = document.createElement('div');
          msgQuoteBox.className = 'bubble-quote-box clickable';
          var msgQuoteMeta = document.createElement('div');
          msgQuoteMeta.className = 'bubble-quote-meta';
          var mqTimeStr = formatTime(quotedMessage.ts);
          var mqWho = quotedMessage.role === 'user' ? '自己' : '桌寵';
          msgQuoteMeta.textContent = '↩️ ' + mqWho + (mqTimeStr ? (' · ' + mqTimeStr) : '');
          var msgQuoteText = document.createElement('div');
          msgQuoteText.className = 'bubble-quote-reply';
          msgQuoteText.textContent = quotedMessage.text;
          msgQuoteBox.appendChild(msgQuoteMeta);
          msgQuoteBox.appendChild(msgQuoteText);
          msgQuoteBox.onclick = function () {
            scrollToQuotedTarget('', quotedMessage.ts);
          };
          bubble.appendChild(msgQuoteBox);
        }

        if (hasText || !hasSticker) {
          var textEl = document.createElement('div');
          textEl.className = 'bubble-text';
          textEl.innerHTML = renderMarkdownSafe(text || '');
          bubble.appendChild(textEl);
        }

        if (timeStr) {
          bubble.classList.add('has-time');
          var timeEl = document.createElement('div');
          timeEl.className = 'bubble-time';
          timeEl.textContent = timeStr;
          bubble.appendChild(timeEl);
        }

        if (timestamp !== null && hasText) {
          attachBubbleDropdownMenu(wrap, bubble, {
            kind: 'message',
            role: role === 'user' ? 'user' : 'bot',
            text: text,
            ts: timestamp
          });
        }

        wrap.appendChild(bubble);
      }

      if (metaText) {
        var meta = document.createElement('div');
        meta.className = 'meta';
        meta.textContent = metaText;
        wrap.appendChild(meta);
      }
      chatEl.appendChild(wrap);
      chatEl.scrollTop = chatEl.scrollHeight;
      if (role === 'bot' && !isInitialHistoryHydrating && timestamp !== null && window.DesktopAdapter && typeof window.DesktopAdapter.notifyBotMessage === 'function') {
        var msgDedupId = 'msg:' + String(timestamp) + ':' + String((text || '').trim().slice(0, 32));
        window.DesktopAdapter.notifyBotMessage(text, stickerObj, msgDedupId);
      }
      return wrap;
    }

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

    // ==================== [STATE_SYNC & QUICK_ACTIONS] ====================
    function updateHeaderStatsDisplay() {
      var st = loadCareLocalStore();
      var boredomVal = clampVal(st.boredom !== undefined ? st.boredom : 0);
      var activityStr = (typeof st.activity === 'string' && st.activity.trim())
        ? st.activity.trim()
        : getFallbackActivityText(st.energy, boredomVal);

      if (petStatsEl) {
        petStatsEl.textContent = '好感度 ' + st.affection + ' ｜ 活力 ' + st.energy + ' ｜ 無聊度 ' + boredomVal + '%';
      }
      if (petAffectionValEl) {
        petAffectionValEl.textContent = String(st.affection);
      }
      if (petAffectionFillEl) {
        petAffectionFillEl.style.width = st.affection + '%';
      }
      if (petEnergyValEl) {
        petEnergyValEl.textContent = String(st.energy);
      }
      if (petEnergyFillEl) {
        petEnergyFillEl.style.width = st.energy + '%';
      }
      if (petActivityTextEl) {
        petActivityTextEl.textContent = activityStr;
      }
      if (petBoredomTextEl) {
        petBoredomTextEl.textContent = boredomVal + '%';
      }
      if (petBoredomFillEl) {
        petBoredomFillEl.style.width = boredomVal + '%';
        var fillLevel = boredomVal >= 70 ? 'high' : (boredomVal >= 35 ? 'mid' : 'low');
        petBoredomFillEl.className = 'boredom-fill ' + fillLevel;
      }
      if (petStatusNoteEl) {
        var displayNote = st.statusNote || getMoodLabel(st.energy, st.affection);
        var currentMood = getMoodFromStats(st.energy, st.affection, st.mood);
        petStatusNoteEl.innerHTML = '';
        if (displayNote) {
          var noteIcon = document.createElement('img');
          noteIcon.className = 'mood-sticker-img status-note-sticker-img';
          noteIcon.src = resolveMoodStickerUrl(currentMood);
          noteIcon.alt = currentMood;
          noteIcon.draggable = false;
          var noteSpan = document.createElement('span');
          noteSpan.textContent = displayNote;
          petStatusNoteEl.appendChild(noteIcon);
          petStatusNoteEl.appendChild(noteSpan);
        }
        petStatusNoteEl.title = displayNote || '';
      }
      setPetMood(st.mood || 'idle');
      if (typeof window.refreshCareModalBars === 'function') {
        window.refreshCareModalBars(st, boredomVal, activityStr);
      }
    }

    window.syncPetStatsFromBackend = function (affectionVal, energyVal, extraObj, statusNoteVal, moodVal) {
      var st = loadCareLocalStore();
      if (affectionVal !== undefined && affectionVal !== null) {
        st.affection = clampVal(affectionVal);
      }
      if (energyVal !== undefined && energyVal !== null) {
        st.energy = clampVal(energyVal);
      }
      if (extraObj && typeof extraObj === 'object') {
        if (extraObj.boredom !== undefined && extraObj.boredom !== null) {
          st.boredom = clampVal(extraObj.boredom);
        }
        if (typeof extraObj.activity === 'string' && extraObj.activity.trim()) {
          st.activity = extraObj.activity.trim();
        }
      }
      if (typeof statusNoteVal === 'string') {
        st.statusNote = statusNoteVal;
      }
      if (moodVal && MOOD_STICKER_MAP[moodVal]) {
        st.mood = normalizeMood(moodVal);
        setPetMood(st.mood);
      }
      saveCareLocalStore(st);
      updateHeaderStatsDisplay();
      window.dispatchEvent(new CustomEvent(PET_UI_EVENTS.PET_STATE_UPDATED, { detail: st }));
    };

    function applyPetState(ps) {
      if (!ps || typeof ps !== 'object') return;
      var extra = (ps.extra && typeof ps.extra === 'object') ? ps.extra : {};
      window.syncPetStatsFromBackend(ps.affection, ps.energy, extra, ps.status_note || '', ps.mood || '');
    }

    async function triggerLifecycleTick(silent) {
      var cfg = getConfig();
      if (!cfg.token) return null;
      try {
        var res = await fetch('/v1/pet/lifecycle/tick?uid=' + encodeURIComponent(cfg.uid), {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + cfg.token }
        });
        var data = await res.json();
        if (data && data.ok && data.pet_state) {
          applyPetState(data.pet_state);
          if (!silent) {
            triggerAvatarBounce();
          }
          return data.pet_state;
        }
      } catch (e) {}
      return null;
    }

    var lastSyncedActiveAt = '';
    var lastSyncedReactionTs = 0;
    var isSyncingHistory = false;
    var hasCompletedInitialHistorySync = false;

    var SEEN_SERVER_BOT_KEYS_STORAGE_KEY = 'pet_seen_server_bot_keys_v1';
    var lastKnownSyncedBotKey = '';
    var lastServerHistoryBotMsg = null;
    var lastServerHistoryBotTs = 0;

    function buildBotHistoryKey(text, ts, stickerObj) {
      var cleanText = typeof text === 'string' ? text.trim() : '';
      var stickerId = (stickerObj && stickerObj.id) ? String(stickerObj.id) : '';
      var numTs = Number(ts) || 0;
      return cleanText + '|' + stickerId + '|' + numTs;
    }

    function loadSeenServerBotKeys() {
      try {
        var raw = localStorage.getItem(SEEN_SERVER_BOT_KEYS_STORAGE_KEY);
        var arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.filter(function (k) { return typeof k === 'string' && k.length > 0; }).slice(-80) : [];
      } catch (e) {
        return [];
      }
    }

    var seenServerBotKeysList = loadSeenServerBotKeys();
    var seenServerBotKeySet = {};
    seenServerBotKeysList.forEach(function (k) {
      seenServerBotKeySet[k] = true;
    });

    function saveSeenServerBotKeys() {
      try {
        localStorage.setItem(SEEN_SERVER_BOT_KEYS_STORAGE_KEY, JSON.stringify(seenServerBotKeysList.slice(-80)));
      } catch (e) {}
    }

    function markServerBotKeySeen(key) {
      if (!key) return;
      if (!seenServerBotKeySet[key]) {
        seenServerBotKeySet[key] = true;
        seenServerBotKeysList.push(key);
        if (seenServerBotKeysList.length > 80) {
          var removed = seenServerBotKeysList.shift();
          if (removed) delete seenServerBotKeySet[removed];
        }
        saveSeenServerBotKeys();
      }
    }

    function rememberServerBotMessage(text, stickerObj, ts) {
      var cleanText = typeof text === 'string' ? text.trim() : '';
      var stickerId = (stickerObj && stickerObj.id) ? String(stickerObj.id) : '';
      var numTs = Number(ts) || Date.now();
      if (!cleanText && !stickerId) return;
      var key = buildBotHistoryKey(cleanText, numTs, stickerObj);
      markServerBotKeySeen(key);
      lastKnownSyncedBotKey = key;
      lastServerHistoryBotMsg = {
        text: cleanText,
        stickerId: stickerId,
        time: numTs,
        key: key
      };
      if (numTs > lastServerHistoryBotTs) {
        lastServerHistoryBotTs = numTs;
      }
    }

    window.rememberServerBotMessage = rememberServerBotMessage;

    function renderMergedChatTimeline(chatItems, reactionItems) {
      if (!chatEl) return;
      var timeline = [];
      (chatItems || []).forEach(function (item, idx) {
        timeline.push({
          kind: 'message',
          sortTs: Number(item.time) || idx,
          order: idx,
          item: item
        });
      });
      var baseIdx = (chatItems || []).length;
      (reactionItems || []).forEach(function (rx, idx) {
        if (!rx || !rx.reply) return;
        timeline.push({
          kind: 'reaction',
          sortTs: Number(rx.ts) || 0,
          order: baseIdx + idx,
          item: rx
        });
      });
      timeline.sort(function (a, b) {
        if (a.sortTs !== b.sortTs) return a.sortTs - b.sortTs;
        return a.order - b.order;
      });

      chatEl.innerHTML = '';
      if (timeline.length === 0) {
        isInitialHistoryHydrating = true;
        renderMessage('bot', '嗨主人！點右上角「設定」填入你的連線 Token 後，就可以正式開始聊天或點「🎮 餵食與遊戲」陪我玩囉！', '', Date.now());
        isInitialHistoryHydrating = false;
        return;
      }

      isInitialHistoryHydrating = true;
      timeline.forEach(function (entry) {
        if (entry.kind === 'reaction') {
          renderReactionInChat(entry.item);
        } else {
          var m = entry.item;
          renderMessage(m.role, m.text, m.meta, m.time, m.sticker || null, m.quoted_reaction || null, m.quoted_message || null);
        }
      });
      isInitialHistoryHydrating = false;
      chatEl.scrollTop = chatEl.scrollHeight;
    }

    async function syncChatHistory() {
      var cfg = getConfig();
      if (!cfg.token || isSyncingHistory) return false;
      isSyncingHistory = true;
      try {
        var prevServerBot = lastServerHistoryBotMsg;
        var prevKey = lastKnownSyncedBotKey || (prevServerBot ? prevServerBot.key : '');
        var prevServerTs = lastServerHistoryBotTs;

        var authHeaders = { 'Authorization': 'Bearer ' + cfg.token };
        var results = await Promise.all([
          fetch('/v1/pet/history?uid=' + encodeURIComponent(cfg.uid), { headers: authHeaders }),
          fetch('/v1/pet/reactions?uid=' + encodeURIComponent(cfg.uid) + '&hours=24&limit=30', { headers: authHeaders }).catch(function () { return null; })
        ]);
        var data = await results[0].json();
        var rxData = null;
        if (results[1] && results[1].ok) {
          try { rxData = await results[1].json(); } catch (_rxErr) {}
        }
        if (rxData && rxData.ok && Array.isArray(rxData.reactions)) {
          cachedRecentReactions = rxData.reactions;
          if (rxData.reactions.length > 0 && Number(rxData.reactions[0].ts) > lastSyncedReactionTs) {
            lastSyncedReactionTs = Number(rxData.reactions[0].ts);
          }
        }

        if (data && data.ok && Array.isArray(data.history)) {
          var filteredHistory = filterChatHistoryItems(data.history);
          saveLocalLog(filteredHistory);
          var nextLastBot = null;
          for (var n = filteredHistory.length - 1; n >= 0; n--) {
            if (filteredHistory[n] && filteredHistory[n].role === 'bot') {
              nextLastBot = filteredHistory[n];
              break;
            }
          }
          var nextTs = nextLastBot ? (Number(nextLastBot.time) || 0) : 0;
          var nextKey = nextLastBot ? buildBotHistoryKey(nextLastBot.text, nextTs, nextLastBot.sticker) : '';
          var alreadySeen = Boolean(nextKey && seenServerBotKeySet[nextKey]);
          var isOlderOrSameTs = Boolean(prevServerTs > 0 && nextTs > 0 && nextTs <= prevServerTs);
          var isSameBotContent = Boolean(
            prevServerBot &&
            nextLastBot &&
            prevServerBot.text === (nextLastBot.text || '').trim() &&
            prevServerBot.stickerId === ((nextLastBot.sticker && nextLastBot.sticker.id) || '') &&
            (nextTs === 0 || prevServerBot.time === 0 || Math.abs(nextTs - prevServerBot.time) < 300000)
          );

          var isInitialSync = !hasCompletedInitialHistorySync;
          hasCompletedInitialHistorySync = true;

          // 登記所有來自伺服器歷史的 bot 訊息，避免日後倒退或重複推送
          filteredHistory.forEach(function (item) {
            if (item && item.role === 'bot') {
              markServerBotKeySeen(buildBotHistoryKey(item.text, item.time, item.sticker));
            }
          });
          if (nextLastBot && nextKey) {
            lastKnownSyncedBotKey = nextKey;
            lastServerHistoryBotMsg = {
              text: (nextLastBot.text || '').trim(),
              stickerId: (nextLastBot.sticker && nextLastBot.sticker.id) ? String(nextLastBot.sticker.id) : '',
              time: nextTs,
              key: nextKey
            };
            if (nextTs > lastServerHistoryBotTs) {
              lastServerHistoryBotTs = nextTs;
            }
          }

          if (!sendBtn.disabled) {
            renderMergedChatTimeline(filteredHistory, cachedRecentReactions);
            if (
              !isInitialSync &&
              nextLastBot &&
              prevKey &&
              nextKey &&
              nextKey !== prevKey &&
              !alreadySeen &&
              !isOlderOrSameTs &&
              !isSameBotContent &&
              window.DesktopAdapter &&
              typeof window.DesktopAdapter.notifyBotMessage === 'function'
            ) {
              window.DesktopAdapter.notifyBotMessage(nextLastBot.text, nextLastBot.sticker || null, 'srv:' + nextKey);
            }
          }
          return true;
        }
      } catch (e) {} finally {
        isSyncingHistory = false;
      }
      return false;
    }

    async function syncPetState(withFeedback) {
      var cfg = getConfig();
      if (!cfg.token) return null;
      try {
        var res = await fetch('/v1/pet/state?uid=' + encodeURIComponent(cfg.uid), {
          headers: { 'Authorization': 'Bearer ' + cfg.token }
        });
        var data = await res.json();
        if (data && data.ok && data.pet_state) {
          var serverActiveAt = data.pet_state.last_active_at || '';
          var serverReactionTs = Number(data.last_reaction_ts) || 0;
          if (
            withFeedback ||
            (serverActiveAt && serverActiveAt !== lastSyncedActiveAt) ||
            (serverReactionTs > lastSyncedReactionTs) ||
            !lastSyncedActiveAt
          ) {
            lastSyncedActiveAt = serverActiveAt || 'synced';
            if (serverReactionTs > lastSyncedReactionTs) {
              lastSyncedReactionTs = serverReactionTs;
            }
            syncChatHistory();
          }
          var ext = data.pet_state.extra;
          if (!ext || typeof ext !== 'object' || ext.boredom === undefined || !ext.activity) {
            return await triggerLifecycleTick(!withFeedback);
          } else {
            applyPetState(data.pet_state);
            if (withFeedback) {
              triggerAvatarBounce();
            }
            return data.pet_state;
          }
        }
      } catch (e) {}
      return null;
    }

    window.triggerLifecycleTick = triggerLifecycleTick;
    window.syncPetStateFromServer = syncPetState;
    window.syncChatHistoryFromServer = syncChatHistory;

    // ==================== [STICKERS] ====================
    var STICKER_PACK_CACHE_KEY = 'pet_sticker_pack_v1';
    var RECENT_STICKERS_KEY = 'pet_recent_stickers_v1';
    var stickerBtnEl = document.getElementById('stickerBtn');
    var stickerDrawerEl = document.getElementById('stickerDrawer');
    var closeStickerDrawerBtnEl = document.getElementById('closeStickerDrawerBtn');
    var stickerTabsEl = document.getElementById('stickerTabs');
    var stickerRecentRowEl = document.getElementById('stickerRecentRow');
    var stickerGridEl = document.getElementById('stickerGrid');
    var stickerAttachBarEl = document.getElementById('stickerAttachBar');
    var stickerAttachThumbEl = document.getElementById('stickerAttachThumb');
    var stickerAttachLabelEl = document.getElementById('stickerAttachLabel');
    var clearAttachedStickerBtnEl = document.getElementById('clearAttachedStickerBtn');

    var availableStickers = [];
    var activeStickerCategory = '全部';
    var pendingAttachedSticker = null;

    // ==================== [REACTION_QUOTE] ====================
    var reactionQuoteBtnEl = document.getElementById('reactionQuoteBtn');
    var reactionQuoteBarEl = document.getElementById('reactionQuoteBar');
    var reactionQuoteMetaEl = document.getElementById('reactionQuoteMeta');
    var reactionQuoteTextEl = document.getElementById('reactionQuoteText');
    var clearReactionQuoteBtnEl = document.getElementById('clearReactionQuoteBtn');
    var reactionDrawerEl = document.getElementById('reactionDrawer');
    var reactionDrawerListEl = document.getElementById('reactionDrawerList');
    var refreshReactionsBtnEl = document.getElementById('refreshReactionsBtn');
    var closeReactionDrawerBtnEl = document.getElementById('closeReactionDrawerBtn');

    var pendingQuotedReaction = null;
    var pendingQuotedMessage = null;
    var cachedRecentReactions = [];

    function formatReactionRelativeTime(ts) {
      var n = Number(ts);
      if (!n || isNaN(n)) return '';
      var diffSec = Math.max(0, Math.round((Date.now() - n) / 1000));
      var hm = formatTime(n);
      if (diffSec < 60) return '啱啱' + (hm ? (' · ' + hm) : '');
      var mins = Math.floor(diffSec / 60);
      if (mins < 60) return mins + ' 分鐘前' + (hm ? (' · ' + hm) : '');
      var hrs = Math.floor(mins / 60);
      if (hrs < 24) return hrs + ' 小時前' + (hm ? (' · ' + hm) : '');
      return hm || '較早前';
    }

    function clearPendingQuotedReaction() {
      pendingQuotedReaction = null;
      pendingQuotedMessage = null;
      if (reactionQuoteBarEl) {
        reactionQuoteBarEl.style.display = 'none';
      }
    }

    function setPendingQuotedReaction(rx) {
      if (!rx || typeof rx.reply !== 'string' || !rx.reply.trim()) {
        clearPendingQuotedReaction();
        return;
      }
      pendingQuotedMessage = null;
      pendingQuotedReaction = {
        id: String(rx.id || ('rx_inline_' + (rx.ts || Date.now()))),
        ts: Number(rx.ts) || Date.now(),
        app_identity: String(rx.app_identity || rx.app_title || '桌面反應').slice(0, 80),
        reply: rx.reply.trim().slice(0, 140),
        summary: typeof rx.summary === 'string' ? rx.summary.trim().slice(0, 220) : ''
      };
      if (reactionQuoteBarEl && reactionQuoteMetaEl && reactionQuoteTextEl) {
        var ageText = formatReactionRelativeTime(pendingQuotedReaction.ts);
        reactionQuoteMetaEl.textContent = '↩️ 回覆反應 · ' + pendingQuotedReaction.app_identity + (ageText ? ('（' + ageText + '）') : '');
        reactionQuoteTextEl.textContent = '「' + pendingQuotedReaction.reply + '」';
        reactionQuoteBarEl.style.display = 'flex';
      }
      if (reactionDrawerEl) {
        reactionDrawerEl.style.display = 'none';
      }
      if (inputEl && !isMobileTouchDevice()) {
        setTimeout(function () {
          try { inputEl.focus(); } catch (e) {}
        }, 40);
      }
    }

    function setPendingQuotedMessage(msg) {
      if (!msg || typeof msg.text !== 'string' || !msg.text.trim()) {
        clearPendingQuotedReaction();
        return;
      }
      pendingQuotedReaction = null;
      pendingQuotedMessage = {
        role: msg.role === 'user' ? 'user' : 'bot',
        text: msg.text.trim().slice(0, 240),
        ts: Number(msg.ts) || Date.now()
      };
      if (reactionQuoteBarEl && reactionQuoteMetaEl && reactionQuoteTextEl) {
        var who = pendingQuotedMessage.role === 'user' ? '自己' : '桌寵';
        var hm = formatTime(pendingQuotedMessage.ts);
        reactionQuoteMetaEl.textContent = '↩️ 回覆' + who + (hm ? (' · ' + hm) : '');
        reactionQuoteTextEl.textContent = '「' + pendingQuotedMessage.text + '」';
        reactionQuoteBarEl.style.display = 'flex';
      }
      if (reactionDrawerEl) {
        reactionDrawerEl.style.display = 'none';
      }
      if (inputEl && !isMobileTouchDevice()) {
        setTimeout(function () {
          try { inputEl.focus(); } catch (e) {}
        }, 40);
      }
    }

    window.setPendingQuotedReaction = setPendingQuotedReaction;
    window.setPendingQuotedMessage = setPendingQuotedMessage;
    window.clearPendingQuotedReaction = clearPendingQuotedReaction;

    function renderReactionDrawerList(items) {
      if (!reactionDrawerListEl) return;
      reactionDrawerListEl.innerHTML = '';
      if (!Array.isArray(items) || items.length === 0) {
        var emptyEl = document.createElement('div');
        emptyEl.className = 'reaction-empty';
        emptyEl.textContent = '最近 24 小時未有桌面反應紀錄（電腦開啟畫面感知後會自動同步到所有裝置）';
        reactionDrawerListEl.appendChild(emptyEl);
        return;
      }
      items.forEach(function (rx) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'reaction-item';
        var topRow = document.createElement('div');
        topRow.className = 'reaction-item-top';

        var appPill = document.createElement('span');
        appPill.className = 'reaction-app-pill';
        appPill.textContent = rx.app_identity || rx.app_title || '電腦畫面';
        topRow.appendChild(appPill);

        var timeLabel = document.createElement('span');
        timeLabel.className = 'reaction-time-label';
        timeLabel.textContent = formatReactionRelativeTime(rx.ts);
        topRow.appendChild(timeLabel);

        if (rx.user_engaged) {
          var engaged = document.createElement('span');
          engaged.className = 'reaction-engaged-badge';
          engaged.textContent = '已回覆' + (rx.reply_count > 1 ? (' ×' + rx.reply_count) : '');
          topRow.appendChild(engaged);
        }

        var replyNode = document.createElement('div');
        replyNode.className = 'reaction-item-reply';
        replyNode.textContent = rx.reply || '';

        btn.appendChild(topRow);
        btn.appendChild(replyNode);
        btn.onclick = function () {
          markUserActivity();
          setPendingQuotedReaction(rx);
        };
        reactionDrawerListEl.appendChild(btn);
      });
    }

    async function loadRecentReactions() {
      var cfg = getConfig();
      if (!cfg.token) {
        renderReactionDrawerList([]);
        return;
      }
      if (reactionDrawerListEl && cachedRecentReactions.length === 0) {
        reactionDrawerListEl.innerHTML = '<div class="reaction-empty">載入近期桌面反應中...</div>';
      }
      try {
        var res = await fetch('/v1/pet/reactions?uid=' + encodeURIComponent(cfg.uid) + '&hours=24&limit=30', {
          headers: { 'Authorization': 'Bearer ' + cfg.token }
        });
        var data = await res.json();
        if (data && data.ok && Array.isArray(data.reactions)) {
          cachedRecentReactions = data.reactions;
          renderReactionDrawerList(cachedRecentReactions);
        } else {
          renderReactionDrawerList(cachedRecentReactions);
        }
      } catch (e) {
        renderReactionDrawerList(cachedRecentReactions);
      }
    }

    function clearPendingSticker() {
      pendingAttachedSticker = null;
      if (stickerAttachBarEl) {
        stickerAttachBarEl.style.display = 'none';
      }
    }

    function setPendingSticker(st) {
      pendingAttachedSticker = st;
      if (stickerAttachBarEl && stickerAttachThumbEl && stickerAttachLabelEl) {
        stickerAttachThumbEl.src = st.url;
        stickerAttachThumbEl.alt = st.label;
        stickerAttachLabelEl.textContent = '已附加貼圖：' + st.label + '（按傳送將與文字一併送出）';
        stickerAttachBarEl.style.display = 'flex';
      }
    }

    function loadRecentStickerIds() {
      try {
        var arr = JSON.parse(localStorage.getItem(RECENT_STICKERS_KEY) || '[]');
        return Array.isArray(arr) ? arr : [];
      } catch (e) {
        return [];
      }
    }

    function recordRecentSticker(id) {
      var list = loadRecentStickerIds().filter(function (x) { return x !== id; });
      list.unshift(id);
      localStorage.setItem(RECENT_STICKERS_KEY, JSON.stringify(list.slice(0, 6)));
      renderRecentStickers();
    }

    // ==================== [CHAT_API] ====================
    async function sendInteractionRequest(contentText, contextLabel, stickerId, screenContext, quotedReaction, quotedMessage) {
      var cfg = getConfig();
      var inputPayload = {
        type: stickerId ? 'sticker' : 'text',
        content: contentText || ''
      };
      if (stickerId) {
        inputPayload.sticker_id = stickerId;
      }
      var desktopActionsCap = Boolean(
        window.DesktopAdapter &&
        typeof window.DesktopAdapter.canExecuteDesktopActions === 'function' &&
        window.DesktopAdapter.canExecuteDesktopActions()
      );
      var desktopGuiCap = Boolean(
        desktopActionsCap &&
        window.DesktopAdapter &&
        typeof window.DesktopAdapter.canExecuteDesktopGui === 'function' &&
        window.DesktopAdapter.canExecuteDesktopGui()
      );
      var requestPayload = {
        user_id: cfg.uid,
        device: {
          platform: detectPlatform(),
          context: contextLabel || 'PWA 專屬介面'
        },
        input: inputPayload
      };
      if (quotedReaction && quotedReaction.reply) {
        if (quotedReaction.id) {
          requestPayload.quoted_reaction_id = quotedReaction.id;
        }
        requestPayload.quoted_reaction = {
          id: quotedReaction.id,
          ts: quotedReaction.ts,
          app_identity: quotedReaction.app_identity,
          reply: quotedReaction.reply,
          summary: quotedReaction.summary || ''
        };
      } else if (quotedMessage && quotedMessage.text) {
        requestPayload.quoted_message = {
          role: quotedMessage.role === 'user' ? 'user' : 'bot',
          text: quotedMessage.text,
          ts: quotedMessage.ts
        };
      }
      if (desktopActionsCap) {
        requestPayload.capabilities = {
          desktop_actions: true,
          desktop_gui: desktopGuiCap
        };
      }
      if (screenContext) {
        requestPayload.screen_context = screenContext;
      }
      if (window.DesktopAdapter && typeof window.DesktopAdapter.getPetStyleOverride === 'function') {
        try {
          var desktopStyleOverride = await window.DesktopAdapter.getPetStyleOverride();
          if (desktopStyleOverride) {
            requestPayload.style_override = desktopStyleOverride;
          }
        } catch (_styleErr) {}
      }
      var res = await fetch('/v1/pet/interact', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + cfg.token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(requestPayload)
      });
      return await res.json();
    }

    async function sendInteractResumeRequest(continuationId, contextLabel, actionResults) {
      var cfg = getConfig();
      var res = await fetch('/v1/pet/interact/resume', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + cfg.token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          user_id: cfg.uid,
          continuation_id: continuationId,
          device: {
            platform: detectPlatform(),
            context: contextLabel || 'PWA 專屬介面'
          },
          action_results: actionResults || []
        })
      });
      return await res.json();
    }

    async function sendMessage(overrideStickerObj, retryOptions) {
      var opts = retryOptions && typeof retryOptions === 'object' ? retryOptions : null;
      var text = opts && typeof opts.text === 'string' ? opts.text : inputEl.value.trim();
      var chosenSticker = overrideStickerObj || (opts && opts.sticker ? opts.sticker : pendingAttachedSticker) || null;
      var chosenQuote = opts && opts.quote ? Object.assign({}, opts.quote) : (pendingQuotedReaction ? Object.assign({}, pendingQuotedReaction) : null);
      var chosenQuotedMsg = (!chosenQuote && opts && opts.quotedMsg)
        ? Object.assign({}, opts.quotedMsg)
        : ((!chosenQuote && pendingQuotedMessage) ? Object.assign({}, pendingQuotedMessage) : null);
      if (!text && !chosenSticker) return;
      if (sendBtn.disabled) return;

      var cfg = getConfig();
      if (!cfg.token) {
        openSettings();
        return;
      }

      markUserActivity();
      if (!opts || !opts.skipUserAppend) {
        inputEl.value = '';
        inputEl.style.height = 'auto';
        clearPendingSticker();
        clearPendingQuotedReaction();
      }
      if (stickerDrawerEl) stickerDrawerEl.style.display = 'none';
      if (reactionDrawerEl) reactionDrawerEl.style.display = 'none';
      sendBtn.disabled = true;
      sendBtn.setAttribute('aria-busy', 'true');
      sendBtn.textContent = '傳送中';

      if (chosenSticker && chosenSticker.id && (!opts || !opts.skipUserAppend)) {
        recordRecentSticker(chosenSticker.id);
      }

      var userTime = Date.now();
      var userStickerLog = chosenSticker
        ? { id: chosenSticker.id, url: chosenSticker.url, label: chosenSticker.label }
        : null;
      var userQuoteLog = chosenQuote
        ? {
            id: chosenQuote.id,
            ts: chosenQuote.ts,
            app_identity: chosenQuote.app_identity,
            reply: chosenQuote.reply
          }
        : null;
      var userQuotedMsgLog = chosenQuotedMsg
        ? {
            role: chosenQuotedMsg.role,
            text: chosenQuotedMsg.text,
            ts: chosenQuotedMsg.ts
          }
        : null;
      if ((!opts || !opts.skipUserAppend) && !isProactiveTriggerPromptMessage('user', text)) {
        var log = loadLocalLog();
        log.push({
          role: 'user',
          text: text,
          meta: '',
          time: userTime,
          sticker: userStickerLog,
          quoted_reaction: userQuoteLog,
          quoted_message: userQuotedMsgLog
        });
        saveLocalLog(log);
        renderMessage('user', text, '', userTime, userStickerLog, userQuoteLog, userQuotedMsgLog);
      }

      var loadingEl = renderMessage('bot', '思考中...', '', null);
      setPetMood('thinking');

      try {
        var attachedScreenContext = null;
        if (window.DesktopAdapter && typeof window.DesktopAdapter.prepareScreenContext === 'function') {
          var loadingTextNode = loadingEl.querySelector('.bubble-text');
          var screenOutcome = await window.DesktopAdapter.prepareScreenContext(text, function (mode) {
            if (loadingTextNode) {
              loadingTextNode.textContent = mode === 'cloud_vision'
                ? '👁️ 正在擷取畫面（高精度模式）...'
                : '👁️ 正在由本機視覺模型辨識畫面...';
            }
          });
          if (screenOutcome && screenOutcome.attach) {
            var sr = screenOutcome.result;
            if (sr && sr.ok) {
              attachedScreenContext = {
                source: sr.source || 'local_vlm',
                app_title: sr.app_title,
                summary: sr.summary,
                image_base64: sr.image_base64,
                image_mime: sr.image_mime
              };
            } else if (sr) {
              var warnReason = sr.reason || sr.error || '無法擷取畫面';
              renderMessage('bot', '⚠️ 畫面未附帶（' + warnReason + '），我先直接回覆你：', '', Date.now());
            }
          }
          if (loadingTextNode) {
            loadingTextNode.textContent = '思考中...';
          }
        }

        var data = await sendInteractionRequest(
          text,
          'PWA 專屬介面',
          chosenSticker ? chosenSticker.id : '',
          attachedScreenContext,
          chosenQuote,
          chosenQuotedMsg
        );

        var resumeRound = 0;
        var toolLabelMap = {
          pc_clipboard: '讀取/寫入剪貼簿',
          pc_files: '處理本機檔案',
          pc_app_control: '控制電腦程式/視窗',
          pc_run_powershell: '執行 PowerShell 指令',
          pc_look_at_screen: '重新辨識目前畫面',
          pc_gui_action: '操控滑鼠／鍵盤'
        };
        while (
          data &&
          data.status === 'pending_local_actions' &&
          data.continuation_id &&
          resumeRound < 8 &&
          window.DesktopAdapter &&
          typeof window.DesktopAdapter.executePendingActions === 'function'
        ) {
          resumeRound += 1;
          var actionResults = await window.DesktopAdapter.executePendingActions(
            data.actions || [],
            function (progress) {
              var bubbleTextNode = loadingEl.querySelector('.bubble-text');
              if (!bubbleTextNode || !progress) return;
              var label = toolLabelMap[progress.tool] || progress.tool || '執行本機操作';
              if (progress.status === 'running') {
                bubbleTextNode.textContent = '🦾 正在' + label + '...';
              } else if (progress.status === 'done') {
                bubbleTextNode.textContent = '✅ 已完成「' + label + '」，整理回覆中...';
              } else if (progress.status === 'failed') {
                var reason = (progress.result && (progress.result.error || progress.result.reason)) || '未執行';
                bubbleTextNode.textContent = '⚠️ 「' + label + '」：' + reason;
              }
            }
          );
          var bubbleNodeAfter = loadingEl.querySelector('.bubble-text');
          if (bubbleNodeAfter) {
            bubbleNodeAfter.textContent = '思考中...';
          }
          data = await sendInteractResumeRequest(data.continuation_id, 'PWA 專屬介面', actionResults);
        }

        loadingEl.remove();

        var botSticker = (data && data.sticker && data.sticker.url) ? data.sticker : null;
        var reply = (typeof data.reply === 'string') ? data.reply : (botSticker ? '' : JSON.stringify(data));
        var emotion = (data.action && data.action.emotion) ? data.action.emotion : 'idle';
        setPetMood(emotion);
        triggerAvatarBounce();

        if (data.pet_state) {
          if (data.pet_state.last_active_at) {
            lastSyncedActiveAt = data.pet_state.last_active_at;
          }
          var rawExtra = (data.pet_state.extra && typeof data.pet_state.extra === 'object') ? data.pet_state.extra : {};
          var interactExtra = {
            boredom: 0,
            activity: '搖住尾巴開心地陪喺主人身邊 ✨'
          };
          if (typeof rawExtra.activity === 'string' && rawExtra.activity.trim() && rawExtra.boredom === 0) {
            interactExtra.activity = rawExtra.activity.trim();
          }
          if (typeof window.syncPetStatsFromBackend === 'function') {
            window.syncPetStatsFromBackend(
              data.pet_state.affection,
              data.pet_state.energy,
              interactExtra,
              data.pet_state.status_note || '',
              emotion
            );
          } else {
            petStatsEl.textContent = '好感度 ' + data.pet_state.affection + ' ｜ 活力 ' + data.pet_state.energy + ' ｜ 無聊度 0%';
          }
          setTimeout(function () {
            if (typeof window.triggerLifecycleTick === 'function') {
              window.triggerLifecycleTick(true);
            }
          }, 650);
        }

        var metaParts = [];
        if (data.meta && data.meta.model_used) metaParts.push(data.meta.model_used);
        if (data.meta && data.meta.tools_used && data.meta.tools_used.length > 0) {
          metaParts.push('工具: ' + data.meta.tools_used.join(', '));
          if (data.meta.tools_used.indexOf('manage_proactive_messages') >= 0) {
            if (typeof window.refreshProactiveScheduleFromCloud === 'function') {
              window.refreshProactiveScheduleFromCloud(true);
            }
            window.dispatchEvent(new CustomEvent(PET_UI_EVENTS.PROACTIVE_RULES_UPDATED, {
              detail: { at: Date.now() }
            }));
          }
        }
        var metaStr = metaParts.join(' · ');

        var botTime = Date.now();
        rememberServerBotMessage(reply, botSticker, botTime);
        var updatedLog = loadLocalLog();
        updatedLog.push({ role: 'bot', text: reply, meta: metaStr, time: botTime, sticker: botSticker });
        saveLocalLog(updatedLog);
        renderMessage('bot', reply, metaStr, botTime, botSticker);
      } catch (err) {
        loadingEl.remove();
        setPetMood('crashed');
        var errWrap = renderMessage('bot', '⚠️ 連線失敗：' + (err && err.message ? err.message : String(err)), '', Date.now());
        if (errWrap) {
          errWrap.classList.add('error');
          var errBubble = errWrap.querySelector('.bubble');
          if (errBubble) {
            var retryRow = document.createElement('div');
            retryRow.className = 'msg-retry-row';
            var retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'msg-retry-btn';
            retryBtn.textContent = '🔄 重試';
            retryBtn.onclick = function () {
              if (sendBtn.disabled) return;
              errWrap.remove();
              sendMessage(chosenSticker, {
                skipUserAppend: true,
                text: text,
                sticker: chosenSticker,
                quote: chosenQuote,
                quotedMsg: chosenQuotedMsg
              });
            };
            retryRow.appendChild(retryBtn);
            errBubble.appendChild(retryRow);
          }
        }
      } finally {
        sendBtn.disabled = false;
        sendBtn.removeAttribute('aria-busy');
        sendBtn.textContent = '傳送';
        if (!isMobileTouchDevice()) {
          inputEl.focus();
        }
      }
    }

    function handleStickerPick(st) {
      markUserActivity();
      if (inputEl.value.trim().length > 0) {
        setPendingSticker(st);
        if (stickerDrawerEl) stickerDrawerEl.style.display = 'none';
      } else {
        sendMessage(st);
      }
    }

    function renderRecentStickers() {
      if (!stickerRecentRowEl) return;
      var ids = loadRecentStickerIds();
      var matched = [];
      ids.forEach(function (id) {
        for (var i = 0; i < availableStickers.length; i++) {
          if (availableStickers[i].id === id) {
            matched.push(availableStickers[i]);
            break;
          }
        }
      });
      if (matched.length === 0) {
        stickerRecentRowEl.style.display = 'none';
        return;
      }
      stickerRecentRowEl.style.display = 'flex';
      stickerRecentRowEl.innerHTML = '';
      var tag = document.createElement('span');
      tag.className = 'sticker-recent-tag';
      tag.textContent = '最近：';
      stickerRecentRowEl.appendChild(tag);
      matched.forEach(function (st) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sticker-recent-btn';
        btn.title = st.label;
        var img = document.createElement('img');
        img.src = st.url;
        img.alt = st.label;
        btn.appendChild(img);
        btn.onclick = function () { handleStickerPick(st); };
        stickerRecentRowEl.appendChild(btn);
      });
    }

    function renderStickerDrawer() {
      if (!stickerGridEl || !stickerTabsEl) return;

      var categories = ['全部'];
      availableStickers.forEach(function (st) {
        var cat = st.category || '日常';
        if (categories.indexOf(cat) === -1) categories.push(cat);
      });

      stickerTabsEl.innerHTML = '';
      if (categories.length > 2 || availableStickers.length > 8) {
        categories.forEach(function (cat) {
          var tab = document.createElement('button');
          tab.type = 'button';
          tab.className = 'sticker-tab' + (activeStickerCategory === cat ? ' active' : '');
          tab.textContent = cat;
          tab.onclick = function () {
            activeStickerCategory = cat;
            renderStickerDrawer();
          };
          stickerTabsEl.appendChild(tab);
        });
      } else {
        activeStickerCategory = '全部';
        var titleSpan = document.createElement('span');
        titleSpan.style.fontSize = '12px';
        titleSpan.style.color = '#9aa3bd';
        titleSpan.textContent = '🎭 點擊貼圖立即傳送（有打字則附加）';
        stickerTabsEl.appendChild(titleSpan);
      }

      renderRecentStickers();

      stickerGridEl.innerHTML = '';
      var filtered = availableStickers.filter(function (st) {
        return activeStickerCategory === '全部' || (st.category || '日常') === activeStickerCategory;
      });

      if (filtered.length === 0) {
        var emptyEl = document.createElement('div');
        emptyEl.style.fontSize = '12px';
        emptyEl.style.color = '#8c96b2';
        emptyEl.textContent = '尚未載入任何貼圖';
        stickerGridEl.appendChild(emptyEl);
        return;
      }

      filtered.forEach(function (st) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sticker-item';
        var img = document.createElement('img');
        img.src = st.url;
        img.alt = st.label;
        img.loading = 'lazy';
        var label = document.createElement('span');
        label.textContent = st.label;
        btn.appendChild(img);
        btn.appendChild(label);
        btn.onclick = function () { handleStickerPick(st); };
        stickerGridEl.appendChild(btn);
      });
    }

    async function loadStickerPack() {
      try {
        var cached = JSON.parse(localStorage.getItem(STICKER_PACK_CACHE_KEY) || '[]');
        if (Array.isArray(cached) && cached.length > 0) {
          availableStickers = cached;
          renderStickerDrawer();
        }
      } catch (e) {}

      try {
        var res = await fetch('/v1/stickers');
        var data = await res.json();
        if (data && data.ok && Array.isArray(data.stickers)) {
          availableStickers = data.stickers;
          localStorage.setItem(STICKER_PACK_CACHE_KEY, JSON.stringify(availableStickers));
          renderStickerDrawer();
        }
      } catch (e) {}
    }

    if (stickerBtnEl) {
      stickerBtnEl.onclick = function () {
        if (!stickerDrawerEl) return;
        var willOpen = stickerDrawerEl.style.display === 'none';
        if (willOpen && reactionDrawerEl) reactionDrawerEl.style.display = 'none';
        stickerDrawerEl.style.display = willOpen ? 'flex' : 'none';
        if (willOpen) {
          inputEl.blur();
          if (availableStickers.length === 0) {
            loadStickerPack();
          }
        }
      };
    }
    if (closeStickerDrawerBtnEl) {
      closeStickerDrawerBtnEl.onclick = function () {
        if (stickerDrawerEl) stickerDrawerEl.style.display = 'none';
      };
    }
    if (clearAttachedStickerBtnEl) {
      clearAttachedStickerBtnEl.onclick = clearPendingSticker;
    }
    if (reactionQuoteBtnEl) {
      reactionQuoteBtnEl.onclick = function () {
        if (!reactionDrawerEl) return;
        var willOpen = reactionDrawerEl.style.display === 'none';
        if (willOpen && stickerDrawerEl) stickerDrawerEl.style.display = 'none';
        reactionDrawerEl.style.display = willOpen ? 'flex' : 'none';
        if (willOpen) {
          inputEl.blur();
          loadRecentReactions();
        }
      };
    }
    if (closeReactionDrawerBtnEl) {
      closeReactionDrawerBtnEl.onclick = function () {
        if (reactionDrawerEl) reactionDrawerEl.style.display = 'none';
      };
    }
    if (refreshReactionsBtnEl) {
      refreshReactionsBtnEl.onclick = function () {
        loadRecentReactions();
      };
    }
    if (clearReactionQuoteBtnEl) {
      clearReactionQuoteBtnEl.onclick = clearPendingQuotedReaction;
    }

    function triggerQuickInteract(promptText, reactEmoji, tempMood) {
      if (sendBtn.disabled) return;
      var cfg = getConfig();
      if (!cfg.token) {
        openSettings();
        return;
      }
      if (tempMood) {
        setPetMood(tempMood);
      }
      triggerQuickAvatarReaction(reactEmoji);
      inputEl.value = promptText;
      sendMessage();
    }

    if (quickPatBtnEl) {
      quickPatBtnEl.onclick = function () {
        triggerQuickInteract('👋 輕輕摸下你個頭，同你撒個嬌～', 'caring', 'caring');
      };
    }
    if (quickFeedBtnEl) {
      quickFeedBtnEl.onclick = function () {
        triggerQuickInteract('🐟 餵你食塊香脆小魚乾零食，快啲補充活力啦！', 'happy', 'happy');
      };
    }
    if (quickSleepBtnEl) {
      quickSleepBtnEl.onclick = function () {
        triggerQuickInteract('💤 拍拍枕頭哄你瞓覺，乖乖合埋眼休息叉電啦～', 'sleepy', 'sleepy');
      };
    }
    if (quickRefreshBtnEl) {
      quickRefreshBtnEl.onclick = async function () {
        var cfg = getConfig();
        if (!cfg.token) {
          openSettings();
          return;
        }
        markUserActivity();
        quickRefreshBtnEl.disabled = true;
        quickRefreshBtnEl.classList.add('loading');
        quickRefreshBtnEl.textContent = '🔄 同步中...';
        triggerQuickAvatarReaction();
        try {
          await syncPetState(true);
        } finally {
          quickRefreshBtnEl.disabled = false;
          quickRefreshBtnEl.classList.remove('loading');
          quickRefreshBtnEl.textContent = '🔄 刷新狀態';
        }
      };
    }

    if (petActivityBadgeEl) {
      petActivityBadgeEl.onclick = function () {
        triggerLifecycleTick(false);
      };
    }
    if (petBoredomChipEl) {
      petBoredomChipEl.onclick = function () {
        triggerLifecycleTick(false);
      };
    }

    sendBtn.onclick = function () {
      sendMessage();
    };
    inputEl.addEventListener('input', function () {
      markUserActivity();
      this.style.height = 'auto';
      this.style.height = Math.min(this.scrollHeight, 120) + 'px';
    });

    var isImeComposing = false;
    var lastCompositionEndAt = 0;
    inputEl.addEventListener('compositionstart', function () {
      isImeComposing = true;
    });
    inputEl.addEventListener('compositionend', function () {
      isImeComposing = false;
      lastCompositionEndAt = Date.now();
    });
    inputEl.addEventListener('keydown', function (e) {
      markUserActivity();
      if (isMobileTouchDevice()) return;
      if (e.isComposing || isImeComposing || e.keyCode === 229 || (Date.now() - lastCompositionEndAt < 50)) {
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        if (!sendBtn.disabled) {
          sendMessage();
        }
      }
    });

    var initialLog = filterChatHistoryItems(loadLocalLog());
    if (chatEl) chatEl.setAttribute('aria-live', 'off');
    if (initialLog.length === 0) {
      renderMessage('bot', '嗨主人！點右上角「設定」填入你的連線 Token 後，就可以正式開始聊天或點「🎮 餵食與遊戲」陪我玩囉！', '', Date.now());
    } else {
      isInitialHistoryHydrating = true;
      initialLog.forEach(function (item) {
        renderMessage(item.role, item.text, item.meta, item.time, item.sticker || null, item.quoted_reaction || null, item.quoted_message || null);
      });
      isInitialHistoryHydrating = false;
    }
    if (chatEl) chatEl.setAttribute('aria-live', 'polite');

    if (window.DesktopAdapter && typeof window.DesktopAdapter.init === 'function') {
      window.DesktopAdapter.init();
    }
    loadStickerPack();
    applyTimeBasedTheme();
    updateHeaderStatsDisplay();
    if (!getConfig().token) {
      openSettings();
    } else {
      syncPetState(false);
    }
    setInterval(function () {
      applyTimeBasedTheme();
      if (getConfig().token) {
        syncPetState(false);
      }
    }, 60000);
