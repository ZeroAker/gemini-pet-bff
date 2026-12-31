// 狀態條同步、後端寵物狀態／生命週期 tick、歷史訊息去重與時間軸合併渲染。
// 依賴順序：core-model-settings.js 之後；向全域暴露 syncPetStatsFromBackend / syncPetStateFromServer 等。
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

