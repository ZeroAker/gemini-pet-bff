// 訊息氣泡選單、桌面反應卡片、即時反應插入與主聊天訊息渲染（renderMessage）。
// 依賴順序：core-markdown.js 之後；向全域暴露 window.appendLiveReactionToChat。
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

