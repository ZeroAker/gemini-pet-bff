/* [DESKTOP-ADAPTER-ONLY] Do not modify during standard Web Self-Upgrade */
// 主動畫面反應候選處理：新鮮度防線、本機／雲端反應生成、反應日誌同步與漫畫氣泡顯示。
// 依賴順序：desktop-adapter-vision-config.js 之後。
(function () {
  var da = window.__petDaInternal;
  var isReactingToScreen = false;

  async function handleProactiveVisionCandidate(candidate, options) {
    var opts = options || {};
    var forceShow = Boolean(opts.force);
    if (!da.desktopModeActive || !candidate || !candidate.summary) return { shown: false };
    if ((!forceShow && !da.isDesktopChatBubbleClosed())) {
      da.reportBubbleOutcome(candidate, { status: 'skipped', reason: 'panel_open' });
      return { shown: false };
    }
    if (isReactingToScreen) {
      da.reportBubbleOutcome(candidate, { status: 'skipped', reason: 'busy' });
      return { shown: false };
    }
    // Client-side freshness guard: skip stale moments unless forced or urgent Bridge alert
    var capMs = Number(candidate.captured_at_ms) || 0;
    var liveAgeMs = capMs > 0 ? Math.max(0, Date.now() - capMs) : (Number(candidate.frame_age_ms) || 0);
    if (!forceShow && !candidate.bypass_cooldown && liveAgeMs > 12000) {
      da.reportBubbleOutcome(candidate, { status: 'skipped', reason: 'stale_client:' + liveAgeMs + 'ms' });
      return { shown: false, skippedStale: true };
    }
    var cfg = typeof getConfig === 'function' ? getConfig() : null;
    if (!cfg || !cfg.token) {
      da.reportBubbleOutcome(candidate, { status: 'error', reason: 'no_token' });
      return { shown: false, error: '未填入 BFF_ACCESS_TOKEN' };
    }

    isReactingToScreen = true;
    try {
      var styleOverride = await da.getPetStyleOverride();
      var chosenReactionModel = (da.state.cachedVisionConfig && da.state.cachedVisionConfig.reactionModel) || 'balanced';
      var reactPayload = {
        uid: cfg.uid,
        app_title: candidate.app_title || '',
        app_identity: candidate.app_identity || '',
        process_name: candidate.process_name || '',
        visible_evidence: Array.isArray(candidate.visible_evidence) ? candidate.visible_evidence.slice(0, 4) : undefined,
        summary: candidate.summary,
        keywords: Array.isArray(candidate.keywords) ? candidate.keywords.slice(0, 5) : undefined,
        continuity: typeof candidate.continuity === 'string' ? candidate.continuity : undefined,
        matched_keywords: Array.isArray(candidate.matched_keywords) ? candidate.matched_keywords.slice(0, 5) : undefined,
        returned_after_sec: typeof candidate.returned_after_sec === 'number' ? Math.max(0, Math.round(candidate.returned_after_sec)) : undefined,
        mood_hint: candidate.mood_hint || '',
        stay_sec: typeof candidate.stay_sec === 'number' ? Math.max(0, Math.round(candidate.stay_sec)) : undefined,
        recent_memory: da.buildScreenMemoryPayload(candidate),
        sensitivity: candidate.sensitivity || (da.state.cachedVisionConfig && da.state.cachedVisionConfig.proactiveSensitivity) || 'balanced',
        force: forceShow,
        style_override: styleOverride,
        reaction_model: chosenReactionModel === 'fast' ? 'fast' : 'balanced',
        scout_event: candidate.scout_event || '',
        frame_age_sec: liveAgeMs > 0 ? Math.round(liveAgeMs / 100) / 10 : undefined,
        trigger_source: candidate.source || 'standard',
        scene_type: typeof candidate.scene_type === 'string' && candidate.scene_type ? candidate.scene_type : undefined,
        ocr_excerpt: typeof candidate.ocr_excerpt === 'string' && candidate.ocr_excerpt ? candidate.ocr_excerpt.slice(0, 600) : undefined,
        state_delta: typeof candidate.state_delta === 'string' && candidate.state_delta ? candidate.state_delta.slice(0, 200) : undefined,
        game_scene_mode: typeof candidate.game_scene_mode === 'string' && candidate.game_scene_mode ? candidate.game_scene_mode : undefined,
        tension: typeof candidate.tension === 'string' && candidate.tension ? candidate.tension : undefined
      };
      var data;
      var useLocalReaction =
        chosenReactionModel === 'local' &&
        window.electronPet &&
        typeof window.electronPet.generateLocalScreenReaction === 'function';
      if (useLocalReaction) {
        data = await window.electronPet.generateLocalScreenReaction(reactPayload);
      } else {
        var res = await fetch('/v1/pet/screen-react', {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + cfg.token,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(reactPayload)
        });
        data = await res.json();
      }
      if (data && data.ok && data.should_react && data.reply) {
        var reactionTs = Number(data.reaction_ts) || Date.now();
        var reactionId =
          (typeof data.reaction_id === 'string' && data.reaction_id.trim())
            ? data.reaction_id.trim()
            : ('rx_' + reactionTs + '_' + Math.random().toString(36).slice(2, 10));
        var reactionAppIdentity = String(candidate.app_identity || candidate.app_title || candidate.process_name || '電腦畫面').slice(0, 80);
        var reactionSummary = String(candidate.summary || '').slice(0, 220);

        if (useLocalReaction) {
          fetch('/v1/pet/reactions/log', {
            method: 'POST',
            headers: {
              'Authorization': 'Bearer ' + cfg.token,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              uid: cfg.uid,
              id: reactionId,
              ts: reactionTs,
              source: 'local',
              app_identity: reactionAppIdentity,
              app_title: String(candidate.app_title || '').slice(0, 120),
              process_name: String(candidate.process_name || '').slice(0, 64),
              summary: reactionSummary,
              visible_evidence: Array.isArray(candidate.visible_evidence) ? candidate.visible_evidence.slice(0, 4) : undefined,
              keywords: Array.isArray(candidate.keywords) ? candidate.keywords.slice(0, 5) : undefined,
              stay_sec: typeof candidate.stay_sec === 'number' ? candidate.stay_sec : undefined,
              reply: String(data.reply || '').slice(0, 140),
              emotion: data.emotion || 'caring',
              sticker: (data.sticker && data.sticker.id) ? data.sticker.id : null,
              scene_type: typeof candidate.scene_type === 'string' && candidate.scene_type ? candidate.scene_type : undefined,
              assist_type: typeof data.assist_type === 'string' && data.assist_type ? data.assist_type : undefined,
              game_scene_mode: typeof candidate.game_scene_mode === 'string' && candidate.game_scene_mode ? candidate.game_scene_mode : undefined,
              tension: typeof candidate.tension === 'string' && candidate.tension ? candidate.tension : undefined
            })
          }).catch(function () {});
        }

        var bubbleReactionMeta = {
          id: reactionId,
          ts: reactionTs,
          source: useLocalReaction ? 'local' : 'cloud',
          app_identity: reactionAppIdentity,
          app_title: String(candidate.app_title || '').slice(0, 120),
          summary: reactionSummary,
          keywords: Array.isArray(candidate.keywords) ? candidate.keywords.slice(0, 5) : [],
          reply: String(data.reply || '').slice(0, 140),
          emotion: data.emotion || 'caring',
          sticker: data.sticker || null,
          scene_type: typeof candidate.scene_type === 'string' ? candidate.scene_type : '',
          assist_type: typeof data.assist_type === 'string' ? data.assist_type : 'none',
          quick_action: (data.quick_action && typeof data.quick_action === 'object') ? data.quick_action : null
        };

        if (typeof window.appendLiveReactionToChat === 'function') {
          window.appendLiveReactionToChat(bubbleReactionMeta);
        }

        da.state.recentScreenMemoryLog.push({
          ts: reactionTs,
          app_title: String(candidate.app_title || '').slice(0, 100),
          summary: String(candidate.summary || '').slice(0, 180),
          keywords: Array.isArray(candidate.keywords) ? candidate.keywords.slice(0, 5) : [],
          reply: String(data.reply || '').slice(0, 100)
        });
        if (da.state.recentScreenMemoryLog.length > 6) {
          da.state.recentScreenMemoryLog = da.state.recentScreenMemoryLog.slice(-6);
        }
        if (typeof setPetMood === 'function') {
          setPetMood(data.emotion || 'caring');
        } else {
          da.setDesktopMood(data.emotion || 'caring');
        }
        if (typeof triggerAvatarBounce === 'function') {
          triggerAvatarBounce();
        }
        var bubbleModelUsed = (data && data.model_used) ? String(data.model_used) : (useLocalReaction ? 'local' : '');
        var bubbleLatencyMs = (data && typeof data.latency_ms === 'number') ? data.latency_ms : undefined;
        if (forceShow) {
          var settingsModalEl = document.getElementById('settingsModal');
          if (settingsModalEl) settingsModalEl.classList.remove('open');
          da.setChatPanelCollapsed(true);
          setTimeout(function () {
            var forcedRes = da.showAvatarComicBubble(data.reply, data.sticker || null, 'screen-test:' + reactionTs, bubbleReactionMeta);
            if (forcedRes && forcedRes.shown) {
              da.reportBubbleOutcome(candidate, {
                status: 'shown',
                reply: String(data.reply || ''),
                model_used: bubbleModelUsed,
                latency_ms: bubbleLatencyMs,
                reaction_id: reactionId
              });
            } else {
              da.reportBubbleOutcome(candidate, {
                status: 'skipped',
                reason: (forcedRes && forcedRes.reason) || 'not_shown',
                model_used: bubbleModelUsed,
                latency_ms: bubbleLatencyMs,
                reaction_id: reactionId
              });
            }
          }, 240);
        } else if (da.isDesktopChatBubbleClosed()) {
          var showRes = da.showAvatarComicBubble(data.reply, data.sticker || null, 'screen:' + reactionTs, bubbleReactionMeta);
          if (showRes && showRes.shown) {
            da.reportBubbleOutcome(candidate, {
              status: 'shown',
              reply: String(data.reply || ''),
              model_used: bubbleModelUsed,
              latency_ms: bubbleLatencyMs,
              reaction_id: reactionId
            });
          } else {
            da.reportBubbleOutcome(candidate, {
              status: 'skipped',
              reason: (showRes && showRes.reason) || 'not_shown',
              model_used: bubbleModelUsed,
              latency_ms: bubbleLatencyMs,
              reaction_id: reactionId
            });
          }
        } else {
          da.reportBubbleOutcome(candidate, {
            status: 'skipped',
            reason: 'panel_open_after_ai',
            model_used: bubbleModelUsed,
            latency_ms: bubbleLatencyMs,
            reaction_id: reactionId
          });
        }
        return { shown: true, reply: data.reply, reaction_id: reactionId };
      }
      if (data && !data.ok) {
        da.reportBubbleOutcome(candidate, {
          status: 'error',
          reason: String(data.error || 'bff_error').slice(0, 120),
          model_used: data.model_used || '',
          latency_ms: typeof data.latency_ms === 'number' ? data.latency_ms : undefined
        });
        return { shown: false, error: data.error || 'bff_error' };
      }
      da.reportBubbleOutcome(candidate, {
        status: 'ai_quiet',
        reason: (data && data.filtered_reason) ? String(data.filtered_reason) : '',
        model_used: (data && data.model_used) ? String(data.model_used) : (useLocalReaction ? 'local' : ''),
        latency_ms: (data && typeof data.latency_ms === 'number') ? data.latency_ms : undefined
      });
      return { shown: false, skippedByAi: true };
    } catch (e) {
      var errMsg = e && e.message ? e.message : String(e);
      da.reportBubbleOutcome(candidate, { status: 'error', reason: errMsg.slice(0, 120) });
      return { shown: false, error: errMsg };
    } finally {
      isReactingToScreen = false;
    }
  }


  da.handleProactiveVisionCandidate = handleProactiveVisionCandidate;
})();
