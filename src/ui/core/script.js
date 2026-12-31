// Core 入口與事件綁定：貼圖載入／挑選、抽屜／快捷互動／輸入法監聽、初始訊息還原與 60s 輪詢啟動。
// 依賴順序：core 模組最後一支（位於所有 core-*.js 之後、proactive 之前）。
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
