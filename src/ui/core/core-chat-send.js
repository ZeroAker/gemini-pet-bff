// 聊天互動 API 呼叫（/v1/pet/interact、/resume）與 sendMessage 主流程（含畫面附帶與本機工具迴圈）。
// 依賴順序：core-stickers-reactions.js 之後；保留 /v1/pet/interact 核心錨點。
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

