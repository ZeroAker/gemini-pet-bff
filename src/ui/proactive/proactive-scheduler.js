// AI 隨機文案解析、主動關懷通知氣泡呈現、雲端 claim 去重搶佔與到期排程檢查迴圈。
// 依賴順序：proactive-panel.js 之後。
    async function resolveProactiveMessageText(rule) {
      var fallbackMsg = rule.message || '主人～記得休息一下喝口水喔！🐾';
      if (!rule.aiGenerated) {
        return { text: fallbackMsg, aiUsed: false };
      }
      var cfg = getConfig();
      if (!cfg.token) {
        return { text: fallbackMsg, aiUsed: false };
      }
      try {
        var prompt = '【主動關懷觸發】請根據主題「' + (rule.title || '日常關懷') + '」與參考提示「' + fallbackMsg + '」，以桌寵溫暖可愛的語氣，即時隨機生成一句自然且不重複的繁體中文關懷句子（約 20～60 字，請直接輸出那句給主人的關懷話語，不要加引號或其他解釋）。';
        var data = await sendInteractionRequest(prompt, '主動關懷 AI 隨機生成');
        if (data && !data.error && typeof data.reply === 'string' && data.reply.trim().length > 0) {
          if (data.pet_state) {
            if (data.pet_state.last_active_at) {
              lastSyncedActiveAt = data.pet_state.last_active_at;
            }
            if (typeof window.syncPetStatsFromBackend === 'function') {
              window.syncPetStatsFromBackend(data.pet_state.affection, data.pet_state.energy);
            }
          }
          var aiReplyText = data.reply.trim();
          if (typeof window.rememberServerBotMessage === 'function') {
            window.rememberServerBotMessage(aiReplyText, null, Date.now());
          }
          return { text: aiReplyText, aiUsed: true };
        }
      } catch (e) {
        // AI 生成失敗時自動退回原本設定的 message
      }
      return { text: fallbackMsg, aiUsed: false };
    }

    function showProactiveNotification(rule, displayMessage, aiUsed) {
      var finalMsg = displayMessage || rule.message || '';
      var isOnceAlarm = rule.scheduleType === 'once';
      var titlePrefix = isOnceAlarm ? '⏰ ' : '🔔 ';
      var titleText = titlePrefix + (rule.title || '主動關懷提醒') + (rule.aiGenerated ? ' · ✨ AI 隨機生成' : '');
      activeBubbleRule = rule;
      proactiveBubbleIconEl.textContent = rule.icon || (isOnceAlarm ? '⏰' : (rule.aiGenerated ? '✨' : '🐾'));
      proactiveBubbleTitleEl.textContent = titleText;
      proactiveBubbleTextEl.textContent = finalMsg;
      proactiveBubbleEl.classList.add('show');
      setPetMood('caring');
      triggerAvatarBounce();
      startAlarmSound(rule, false);
      trySendSystemNotification(titleText, finalMsg, {
        tag: 'pet-proactive-' + (rule.id || 'alarm'),
        isAlarm: isOnceAlarm || rule.scheduleType === 'daily'
      });

      var nowTs = Date.now();
      var metaLabel = (isOnceAlarm ? '鬧鐘提醒 · ' : '主動關懷 · ') + formatScheduleBadge(rule);
      if (rule.aiGenerated) {
        metaLabel += aiUsed ? ' · ✨ AI 隨機生成' : ' · 備用訊息';
      }
      var log = loadLocalLog();
      log.push({ role: 'bot', text: finalMsg, meta: metaLabel, time: nowTs });
      saveLocalLog(log);
      renderMessage('bot', finalMsg, metaLabel, nowTs);
      window.dispatchEvent(new CustomEvent(PET_UI_EVENTS.PROACTIVE_BUBBLE_SHOWN, {
        detail: { rule: rule, message: finalMsg, aiUsed: Boolean(aiUsed) }
      }));
    }

    async function triggerProactiveRule(rule, forceTrigger) {
      if (!forceTrigger && hasRecentlyTriggeredProactiveRule(rule)) {
        return;
      }
      markProactiveRuleTriggered(rule);
      if (!rule.aiGenerated) {
        showProactiveNotification(rule, rule.message, false);
        return;
      }
      if (isGeneratingProactiveAi) return;
      isGeneratingProactiveAi = true;
      try {
        var result = await resolveProactiveMessageText(rule);
        showProactiveNotification(rule, result.text, result.aiUsed);
      } finally {
        isGeneratingProactiveAi = false;
      }
    }

    async function claimProactiveRuleOnCloud(ruleId, suppressRuleIds, forceTriggerFirst) {
      var cfg = getConfig();
      if (!cfg.token) {
        return { ok: true, claimed: true, offline: true };
      }
      try {
        var res = await fetch('/v1/pet/proactive/claim', {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + cfg.token,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            uid: cfg.uid,
            ruleId: ruleId,
            suppressRuleIds: Array.isArray(suppressRuleIds) ? suppressRuleIds : [],
            timezone: getClientTimeZone(),
            force: Boolean(forceTriggerFirst)
          })
        });
        if (!res.ok) {
          return { ok: false, claimed: false };
        }
        var data = await res.json();
        if (data && data.ok && Array.isArray(data.rules)) {
          applyCloudProactiveData(data);
        }
        return {
          ok: Boolean(data && data.ok),
          claimed: Boolean(data && data.claimed),
          rule: data && Array.isArray(data.rules)
            ? data.rules.find(function (r) { return r.id === ruleId; })
            : null
        };
      } catch (e) {
        return { ok: false, claimed: false };
      }
    }

    async function checkDueProactiveRules(forceTriggerFirst) {
      if (isCheckingDueRules && !forceTriggerFirst) return false;
      if (isGeneratingProactiveAi && !forceTriggerFirst) return false;
      isCheckingDueRules = true;
      try {
        var store = loadProactiveStore();
        if (!store.globalEnabled) return false;

        var now = new Date();
        var nowMs = now.getTime();
        var nowIso = now.toISOString();
        var todayStr = getLocalTodayDateStr();
        var nowMinutes = now.getHours() * 60 + now.getMinutes();
        var idleMinutes = (nowMs - lastUserActivityAt) / 60000;

        var inGlobalCooldown = false;
        if (!forceTriggerFirst) {
          var GLOBAL_COOLDOWN_MS = 3 * 60 * 1000;
          for (var c = 0; c < store.rules.length; c++) {
            var prevAt = store.rules[c] && store.rules[c].lastTriggeredAt;
            if (prevAt) {
              var prevMs = Date.parse(prevAt);
              if (!isNaN(prevMs) && nowMs - prevMs >= 0 && nowMs - prevMs < GLOBAL_COOLDOWN_MS) {
                inGlobalCooldown = true;
                break;
              }
            }
          }
        }

        var dueOnceRules = [];
        var dueOtherRules = [];

        for (var i = 0; i < store.rules.length; i++) {
          var rule = store.rules[i];
          if (!rule.enabled) continue;

          if (forceTriggerFirst) {
            dueOnceRules.push(rule);
            break;
          }

          if (rule.scheduleType === 'once') {
            if (!rule.lastTriggeredAt && !rule.completedAt) {
              var onceTargetMin = parseClientTimeMinutes(rule.time);
              var ruleDate = rule.date || todayStr;
              if (todayStr > ruleDate || (todayStr === ruleDate && nowMinutes >= onceTargetMin)) {
                dueOnceRules.push(rule);
              }
            }
            continue;
          }

          if (inGlobalCooldown) continue;

          if (rule.scheduleType === 'daily') {
            var targetMin = parseClientTimeMinutes(rule.time);
            var diff = nowMinutes - targetMin;
            var lastDateStr = '';
            if (rule.lastTriggeredAt) {
              var ld = new Date(rule.lastTriggeredAt);
              if (!isNaN(ld.getTime())) {
                lastDateStr = ld.getFullYear() + '-' + String(ld.getMonth() + 1).padStart(2, '0') + '-' + String(ld.getDate()).padStart(2, '0');
              }
            }
            if (diff >= 0 && diff <= 120 && lastDateStr !== todayStr) {
              dueOtherRules.push(rule);
            }
          } else if (rule.scheduleType === 'interval') {
            var intervalMs = (rule.intervalMinutes || 60) * 60000;
            var refMs = Date.parse(rule.lastTriggeredAt || rule.createdAt || nowIso);
            if (!isNaN(refMs) && (nowMs - refMs >= intervalMs)) {
              dueOtherRules.push(rule);
            }
          } else if (rule.scheduleType === 'idle') {
            var needIdle = rule.intervalMinutes || 120;
            var lastTrigMs = rule.lastTriggeredAt ? Date.parse(rule.lastTriggeredAt) : 0;
            var cooldownOk = !lastTrigMs || isNaN(lastTrigMs) || (nowMs - lastTrigMs >= needIdle * 60000);
            if (idleMinutes >= needIdle && cooldownOk) {
              dueOtherRules.push(rule);
            }
          }
        }

        var dueRules = dueOnceRules.concat(dueOtherRules);
        if (dueRules.length === 0) return false;

        var triggeredRule = dueRules[0];
        var suppressRuleIds = dueRules
          .slice(1)
          .filter(function (r) { return r.scheduleType !== 'once'; })
          .map(function (r) { return r.id; });

        var claimRes = await claimProactiveRuleOnCloud(triggeredRule.id, suppressRuleIds, forceTriggerFirst);
        if (!claimRes.claimed) {
          return false;
        }
        if (claimRes.offline) {
          dueRules.forEach(function (r) {
            if (r.id === triggeredRule.id || r.scheduleType !== 'once') {
              r.lastTriggeredAt = nowIso;
            }
            if (r.id === triggeredRule.id && r.scheduleType === 'once') {
              r.completedAt = nowIso;
              r.enabled = false;
            }
          });
          saveProactiveStore(store);
        } else if (claimRes.rule) {
          triggeredRule = claimRes.rule;
        }
        await triggerProactiveRule(triggeredRule, Boolean(forceTriggerFirst));
        if (dueOnceRules.length > 1 && !forceTriggerFirst) {
          setTimeout(function () {
            checkDueProactiveRules(false);
          }, 3500);
        }
        return true;
      } finally {
        isCheckingDueRules = false;
      }
    }

