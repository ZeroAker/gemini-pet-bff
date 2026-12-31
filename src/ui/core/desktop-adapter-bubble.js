/* [DESKTOP-ADAPTER-ONLY] Do not modify during standard Web Self-Upgrade */
// 桌面角色靜態圖層預載、情緒切換（含瞌睡揉眼過渡）與漫畫氣泡去重／顯示／隱藏。
// 依賴順序：desktop-adapter-settings.js 之後；執行期呼叫 da.triggerLive2dSpeak 與 da.setChatPanelCollapsed。
(function () {
  var da = window.__petDaInternal;
  var sleepyWakeTimer = null;
  var SLEEPY_WAKE_DURATION_MS = 1800;
  var comicBubbleFadeTimer = null;
  var comicBubbleRemoveTimer = null;
  var lastShownComicBubbleSignature = '';
  var lastShownComicBubbleAt = 0;
  var recentComicBubbleDedupMap = {};
  var currentComicBubbleReaction = null;

  function preloadDesktopAvatarLayers() {
    if (!da.desktopModeActive || !da.el.petReactEl) return;
    var imgs = da.el.petReactEl.querySelectorAll('.pet-avatar-img[data-emotion]');
    for (var i = 0; i < imgs.length; i++) {
      (function (img) {
        img.onerror = function () {
          if (!da.desktopModeActive) return;
          var curSrc = img.getAttribute('src') || '';
          if (curSrc && curSrc !== '/avatar/idle.webp') {
            img.src = '/avatar/idle.webp';
          }
        };
        var dataSrc = img.getAttribute('data-src');
        if (dataSrc && !img.getAttribute('src')) {
          img.src = dataSrc;
        }
      })(imgs[i]);
    }
  }

  function applyDesktopAvatarLayer(emotionKey) {
    if (!da.el.petReactEl) return;
    if (da.state.live2dActive) {
      da.applyLive2dMood(emotionKey);
    } else {
      var imgs = da.el.petReactEl.querySelectorAll('.pet-avatar-img[data-emotion]');
      var matched = false;
      for (var i = 0; i < imgs.length; i++) {
        var isTarget = imgs[i].getAttribute('data-emotion') === emotionKey;
        imgs[i].classList.toggle('active', isTarget);
        if (isTarget) matched = true;
      }
      if (!matched && da.el.petAvatarImgEl) {
        da.el.petAvatarImgEl.classList.add('active');
      }
    }
    da.el.petReactEl.classList.remove('fx-chibi-pop');
    void da.el.petReactEl.offsetWidth;
    da.el.petReactEl.classList.add('fx-chibi-pop');
  }

  function setDesktopMood(mood) {
    if (!da.desktopModeActive) return;
    var m = typeof normalizeMood === 'function' ? normalizeMood(mood) : String(mood || 'idle').toLowerCase();
    if (da.state.currentDesktopAvatarMood === m) {
      return;
    }
    var prevMood = da.state.currentDesktopAvatarMood;
    da.state.currentDesktopAvatarMood = m;

    var validList = (typeof VALID_MOODS !== 'undefined' && Array.isArray(VALID_MOODS))
      ? VALID_MOODS
      : ['idle', 'happy', 'thinking', 'sleepy', 'caring', 'crashed'];

    if (da.el.petStageEl) {
      validList.forEach(function (k) {
        da.el.petStageEl.classList.remove('mood-' + k);
      });
      da.el.petStageEl.classList.add('mood-' + m);
    }
    if (da.el.petBreatheEl) {
      validList.forEach(function (k) {
        da.el.petBreatheEl.classList.remove('mood-' + k);
      });
      da.el.petBreatheEl.classList.add('mood-' + m);
    }

    if (m === 'sleepy') {
      if (sleepyWakeTimer) {
        clearTimeout(sleepyWakeTimer);
        sleepyWakeTimer = null;
      }
      applyDesktopAvatarLayer('sleepy');
      return;
    }

    if (sleepyWakeTimer) {
      return;
    }

    if (prevMood === 'sleepy') {
      applyDesktopAvatarLayer('sleepy_rub_eye');
      sleepyWakeTimer = setTimeout(function () {
        sleepyWakeTimer = null;
        applyDesktopAvatarLayer(da.state.currentDesktopAvatarMood);
      }, SLEEPY_WAKE_DURATION_MS);
      return;
    }

    applyDesktopAvatarLayer(m);
  }

  function buildComicBubbleSignature(text, stickerObj) {
    var cleanText = typeof text === 'string' ? text.trim() : '';
    var stickerKey = (stickerObj && (stickerObj.id || stickerObj.url)) ? String(stickerObj.id || stickerObj.url) : '';
    return cleanText + '||' + stickerKey;
  }

  function pruneComicBubbleDedupMap(now) {
    var keys = Object.keys(recentComicBubbleDedupMap);
    if (keys.length <= 120) return;
    keys.forEach(function (k) {
      var ttl = k.indexOf('id:') === 0 ? 86400000 : 180000;
      if (!recentComicBubbleDedupMap[k] || (now - recentComicBubbleDedupMap[k] >= ttl)) {
        delete recentComicBubbleDedupMap[k];
      }
    });
  }

  function markComicBubbleShown(text, stickerObj, customId) {
    var now = Date.now();
    var sig = buildComicBubbleSignature(text, stickerObj);
    if (sig && sig !== '||') {
      lastShownComicBubbleSignature = sig;
      lastShownComicBubbleAt = now;
      recentComicBubbleDedupMap['sig:' + sig] = now;
    }
    if (customId) {
      recentComicBubbleDedupMap['id:' + String(customId)] = now;
    }
    pruneComicBubbleDedupMap(now);
  }

  function isDuplicateComicBubble(text, stickerObj, customId) {
    var now = Date.now();
    if (customId) {
      var idKey = 'id:' + String(customId);
      if (recentComicBubbleDedupMap[idKey] && (now - recentComicBubbleDedupMap[idKey] < 86400000)) {
        return true;
      }
    }
    var sig = buildComicBubbleSignature(text, stickerObj);
    if (sig && sig !== '||') {
      if (lastShownComicBubbleSignature === sig && (now - lastShownComicBubbleAt < 180000)) {
        return true;
      }
      var sigKey = 'sig:' + sig;
      if (recentComicBubbleDedupMap[sigKey] && (now - recentComicBubbleDedupMap[sigKey] < 180000)) {
        return true;
      }
    }
    return false;
  }

  function isDesktopChatBubbleClosed() {
    if (!da.desktopModeActive) return false;
    var bubbleEl = document.getElementById('desktopChatBubble');
    if (!bubbleEl) return true;
    if (document.body.classList.contains('panel-collapsed') || document.body.classList.contains('panel-closing')) {
      return true;
    }
    if (bubbleEl.classList.contains('hidden') || bubbleEl.classList.contains('closed')) {
      return true;
    }
    return false;
  }

  function hideAvatarComicBubble(immediate) {
    if (!da.desktopModeActive) return;
    if (comicBubbleFadeTimer) {
      clearTimeout(comicBubbleFadeTimer);
      comicBubbleFadeTimer = null;
    }
    if (comicBubbleRemoveTimer) {
      clearTimeout(comicBubbleRemoveTimer);
      comicBubbleRemoveTimer = null;
    }
    if (!da.el.avatarComicBubbleEl) return;
    var shouldRestoreCollapsedWindow = function () {
      if (
        da.desktopModeActive &&
        document.body.classList.contains('panel-collapsed') &&
        !document.body.classList.contains('panel-closing') &&
        window.electronPet &&
        typeof window.electronPet.setExpanded === 'function'
      ) {
        window.electronPet.setExpanded(false);
      }
    };
    if (immediate) {
      currentComicBubbleReaction = null;
      da.el.avatarComicBubbleEl.classList.remove('show', 'hiding');
      shouldRestoreCollapsedWindow();
      return;
    }
    if (da.el.avatarComicBubbleEl.classList.contains('show')) {
      currentComicBubbleReaction = null;
      da.el.avatarComicBubbleEl.classList.remove('show');
      da.el.avatarComicBubbleEl.classList.add('hiding');
      comicBubbleRemoveTimer = setTimeout(function () {
        comicBubbleRemoveTimer = null;
        if (da.el.avatarComicBubbleEl) {
          da.el.avatarComicBubbleEl.classList.remove('hiding');
        }
        shouldRestoreCollapsedWindow();
      }, 250);
    } else {
      da.el.avatarComicBubbleEl.classList.remove('hiding');
      shouldRestoreCollapsedWindow();
    }
  }

  function scheduleComicBubbleAutoHide(delayMs) {
    if (comicBubbleFadeTimer) {
      clearTimeout(comicBubbleFadeTimer);
    }
    comicBubbleFadeTimer = setTimeout(function () {
      comicBubbleFadeTimer = null;
      da.hideAvatarComicBubble(false);
    }, typeof delayMs === 'number' ? delayMs : 12000);
  }

  function showAvatarComicBubble(text, stickerObj, dedupId, reactionMeta) {
    if (!da.desktopModeActive || !da.el.avatarComicBubbleEl || !da.el.avatarComicBubbleContentEl) {
      return { shown: false, reason: 'no_dom' };
    }
    if (!da.isDesktopChatBubbleClosed()) {
      return { shown: false, reason: 'panel_open' };
    }

    var cleanText = typeof text === 'string' ? text.trim() : '';
    if (cleanText) {
      var comicChars = Array.from(cleanText);
      if (comicChars.length > 500) {
        cleanText = comicChars.slice(0, 500).join('') + '...';
      }
    }
    var hasSticker = Boolean(stickerObj && stickerObj.url);
    if (!cleanText && !hasSticker) {
      return { shown: false, reason: 'empty_content' };
    }

    if (isDuplicateComicBubble(cleanText, stickerObj, dedupId)) {
      return { shown: false, reason: 'duplicate' };
    }
    markComicBubbleShown(cleanText, stickerObj, dedupId);

    if (comicBubbleFadeTimer) {
      clearTimeout(comicBubbleFadeTimer);
      comicBubbleFadeTimer = null;
    }
    if (comicBubbleRemoveTimer) {
      clearTimeout(comicBubbleRemoveTimer);
      comicBubbleRemoveTimer = null;
    }

    if (
      document.body.classList.contains('panel-collapsed') &&
      window.electronPet &&
      typeof window.electronPet.setExpanded === 'function'
    ) {
      window.electronPet.setExpanded(true);
    }
    if (window.electronPet && typeof window.electronPet.ensureOnTop === 'function') {
      window.electronPet.ensureOnTop();
    }

    da.el.avatarComicBubbleContentEl.innerHTML = '';
    da.el.avatarComicBubbleContentEl.scrollTop = 0;

    if (hasSticker) {
      var stImg = document.createElement('img');
      stImg.className = 'avatar-comic-bubble-sticker';
      stImg.src = stickerObj.url;
      stImg.alt = stickerObj.meaning || stickerObj.id || '貼圖';
      stImg.draggable = false;
      da.el.avatarComicBubbleContentEl.appendChild(stImg);
    }

    if (cleanText) {
      var txtNode = document.createElement('div');
      txtNode.className = 'avatar-comic-bubble-text';
      if (typeof renderMarkdownSafe === 'function') {
        txtNode.innerHTML = renderMarkdownSafe(cleanText);
      } else {
        txtNode.textContent = cleanText;
      }
      da.el.avatarComicBubbleContentEl.appendChild(txtNode);
    }

    var quickAction =
      reactionMeta &&
      typeof reactionMeta === 'object' &&
      reactionMeta.quick_action &&
      typeof reactionMeta.quick_action === 'object' &&
      typeof reactionMeta.quick_action.label === 'string' &&
      reactionMeta.quick_action.label.trim() &&
      typeof reactionMeta.quick_action.prompt === 'string' &&
      reactionMeta.quick_action.prompt.trim()
        ? {
            label: reactionMeta.quick_action.label.trim().slice(0, 18),
            prompt: reactionMeta.quick_action.prompt.trim().slice(0, 180)
          }
        : null;

    if (quickAction) {
      var actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'avatar-comic-action-chip';
      actionBtn.textContent = quickAction.label;
      actionBtn.title = '點擊展開對話並執行查詢';
      actionBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        ev.preventDefault();
        var clickedReaction = currentComicBubbleReaction;
        currentComicBubbleReaction = null;
        da.hideAvatarComicBubble(true);
        da.setChatPanelCollapsed(false);
        if (clickedReaction && typeof window.setPendingQuotedReaction === 'function') {
          window.setPendingQuotedReaction(clickedReaction);
        }
        setTimeout(function () {
          var inputEl = document.getElementById('msgInput');
          var btnEl = document.getElementById('sendBtn');
          if (inputEl && btnEl) {
            inputEl.value = quickAction.prompt;
            try {
              inputEl.dispatchEvent(new Event('input', { bubbles: true }));
            } catch (_e) {}
            btnEl.click();
          }
        }, 120);
      });
      da.el.avatarComicBubbleContentEl.appendChild(actionBtn);
    }

    currentComicBubbleReaction = (reactionMeta && typeof reactionMeta === 'object' && reactionMeta.reply)
      ? reactionMeta
      : null;
    da.el.avatarComicBubbleEl.title = currentComicBubbleReaction
      ? '點擊展開對話並引用此反應回覆'
      : '點擊展開對話面板';

    da.el.avatarComicBubbleEl.classList.remove('hiding', 'show');
    void da.el.avatarComicBubbleEl.offsetWidth;
    da.el.avatarComicBubbleEl.classList.add('show');

    if (cleanText) {
      da.triggerLive2dSpeak(cleanText);
    }
    da.scheduleComicBubbleAutoHide(quickAction ? 20000 : 12000);
    return { shown: true };
  }


  da.preloadDesktopAvatarLayers = preloadDesktopAvatarLayers;
  da.setDesktopMood = setDesktopMood;
  da.isDesktopChatBubbleClosed = isDesktopChatBubbleClosed;
  da.hideAvatarComicBubble = hideAvatarComicBubble;
  da.scheduleComicBubbleAutoHide = scheduleComicBubbleAutoHide;
  da.showAvatarComicBubble = showAvatarComicBubble;
})();
