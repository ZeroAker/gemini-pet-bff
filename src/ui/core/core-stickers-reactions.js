// 貼圖抽屜／近期貼圖 DOM 與暫存狀態，以及桌面反應／訊息引用抽屜與附加輔助函式。
// 依賴順序：core-state-history.js 之後；向全域暴露 setPendingQuotedReaction / Message / Clear。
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

