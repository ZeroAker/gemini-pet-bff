// 無障礙工具（PetUiA11y）、主動觸發過濾、頭像動態反應、時段主題與時間／貼圖節點工具。
// 依賴順序：core-config.js 之後；向全域暴露 window.PetUiA11y。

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

