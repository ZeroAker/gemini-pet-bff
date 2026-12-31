/* [DESKTOP-ADAPTER-ONLY] Do not modify during standard Web Self-Upgrade */
// 透明視窗滑鼠穿透同步、對話面板收合／切換、桌面氣泡佈局初始化與拖曳／點擊事件綁定。
// 依賴順序：desktop-adapter-bubble.js 之後。
(function () {
  var da = window.__petDaInternal;
  var lastPanelToggleAt = 0;
  var panelCloseTimer = null;
  var lastElectronMouseIgnored = null;

  function syncElectronClickThrough(ignore) {
    if (!da.supportsClickThrough) return;
    var nextIgnore = Boolean(ignore);
    if (lastElectronMouseIgnored === nextIgnore) return;
    lastElectronMouseIgnored = nextIgnore;
    window.electronPet.setIgnoreMouseEvents(nextIgnore);
  }

  function setChatPanelCollapsed(collapsed) {
    if (!da.desktopModeActive) return;
    if (panelCloseTimer) {
      clearTimeout(panelCloseTimer);
      panelCloseTimer = null;
    }
    if (collapsed) {
      if (!document.body.classList.contains('panel-collapsed')) {
        document.body.classList.add('panel-closing');
        panelCloseTimer = setTimeout(function () {
          panelCloseTimer = null;
          document.body.classList.remove('panel-closing');
          document.documentElement.classList.add('panel-collapsed-root');
          document.body.classList.add('panel-collapsed');
          if (!da.supportsClickThrough && window.electronPet && typeof window.electronPet.setExpanded === 'function') {
            window.electronPet.setExpanded(false);
          }
        }, 180);
      }
      if (da.supportsClickThrough && window.electronPet && typeof window.electronPet.setExpanded === 'function') {
        window.electronPet.setExpanded(false);
      }
    } else {
      da.hideAvatarComicBubble(true);
      document.body.classList.remove('panel-closing');
      document.documentElement.classList.remove('panel-collapsed-root');
      document.body.classList.remove('panel-collapsed');
      if (window.electronPet && typeof window.electronPet.setExpanded === 'function') {
        window.electronPet.setExpanded(true);
      }
      if (window.electronPet && typeof window.electronPet.ensureOnTop === 'function') {
        window.electronPet.ensureOnTop();
      }
      if (typeof chatEl !== 'undefined' && chatEl) {
        setTimeout(function () {
          chatEl.scrollTop = chatEl.scrollHeight;
        }, 50);
      }
    }
  }

  function togglePetChatPanel() {
    if (!da.desktopModeActive) return;
    var now = Date.now();
    if (now - lastPanelToggleAt < 180) return;
    lastPanelToggleAt = now;
    var isCurrentlyHidden = document.body.classList.contains('panel-collapsed') || document.body.classList.contains('panel-closing');
    da.setChatPanelCollapsed(!isCurrentlyHidden);
  }

  function initDesktopBubbleLayout() {
    if (!da.desktopModeActive) {
      if (da.el.petStageEl) {
        da.el.petStageEl.style.display = 'none';
      }
      if (da.el.windowLayerFieldEl) {
        da.el.windowLayerFieldEl.style.display = 'none';
      }
      if (da.el.desktopDisplaySettingsEntryEl) {
        da.el.desktopDisplaySettingsEntryEl.style.display = 'none';
      }
      return;
    }

    document.documentElement.classList.add('mode-desktop', 'is-desktop', 'panel-collapsed-root');
    document.body.classList.add('mode-desktop', 'is-desktop', 'panel-collapsed');

    if (da.el.windowLayerFieldEl) {
      da.el.windowLayerFieldEl.style.display = 'block';
    }
    if (da.el.desktopDisplaySettingsEntryEl) {
      da.el.desktopDisplaySettingsEntryEl.style.display = da.hasElectronDisplaySettings() ? 'block' : 'none';
    }
    if (da.el.petStageEl) {
      da.el.petStageEl.style.display = 'flex';
    }
    da.preloadDesktopAvatarLayers();

    var bubbleWrap = document.getElementById('desktopChatBubble');
    if (!bubbleWrap) {
      bubbleWrap = document.createElement('div');
      bubbleWrap.id = 'desktopChatBubble';
      bubbleWrap.className = 'desktop-chat-bubble no-drag';

      var children = Array.prototype.slice.call(document.body.children);
      for (var i = 0; i < children.length; i++) {
        var child = children[i];
        if (child.id === 'petStage' || child.id === 'ui-script' || child.tagName === 'SCRIPT') {
          continue;
        }
        bubbleWrap.appendChild(child);
      }
      document.body.insertBefore(bubbleWrap, da.el.petStageEl || null);
    }

    var collapseBtnEl = document.getElementById('collapseBubbleBtn');
    if (collapseBtnEl) {
      collapseBtnEl.onclick = function (e) {
        e.stopPropagation();
        da.setChatPanelCollapsed(true);
      };
    }

    if (window.electronPet && typeof window.electronPet.setExpanded === 'function') {
      window.electronPet.setExpanded(false);
    }
  }

  function bindDesktopStageEvents() {
    if (da.el.avatarComicBubbleEl) {
      da.el.avatarComicBubbleEl.addEventListener('mousedown', function (e) {
        e.stopPropagation();
      });
      da.el.avatarComicBubbleEl.addEventListener('wheel', function (e) {
        e.stopPropagation();
        da.scheduleComicBubbleAutoHide(12000);
      }, { passive: true });
      da.el.avatarComicBubbleEl.addEventListener('touchstart', function (e) {
        e.stopPropagation();
        da.scheduleComicBubbleAutoHide(12000);
      }, { passive: true });
      da.el.avatarComicBubbleEl.addEventListener('touchmove', function (e) {
        e.stopPropagation();
        da.scheduleComicBubbleAutoHide(12000);
      }, { passive: true });
      if (da.el.avatarComicBubbleContentEl) {
        da.el.avatarComicBubbleContentEl.addEventListener('scroll', function () {
          da.scheduleComicBubbleAutoHide(12000);
        }, { passive: true });
      }
      da.el.avatarComicBubbleEl.addEventListener('click', function (e) {
        e.stopPropagation();
        var clickedReaction = currentComicBubbleReaction;
        currentComicBubbleReaction = null;
        da.hideAvatarComicBubble(true);
        da.setChatPanelCollapsed(false);
        if (clickedReaction && typeof window.setPendingQuotedReaction === 'function') {
          window.setPendingQuotedReaction(clickedReaction);
        }
      });
    }

    if (da.el.windowLayerSelectEl) {
      da.el.windowLayerSelectEl.addEventListener('change', function () {
        da.applyWindowLayer(da.el.windowLayerSelectEl.value, true);
      });
    }

    if (da.el.openDesktopDisplaySettingsBtnEl) {
      da.el.openDesktopDisplaySettingsBtnEl.addEventListener('click', function () {
        if (da.hasElectronDisplaySettings()) {
          window.electronPet.openSettings();
        }
      });
    }

    if (!da.el.petStageEl || !da.desktopModeActive) return;

    var dragState = {
      active: false,
      moved: false,
      startScreenX: 0,
      startScreenY: 0,
      lastScreenX: 0,
      lastScreenY: 0
    };

    var ctRafPending = false;
    var lastCtEvent = null;
    function flushClickThroughCheck() {
      ctRafPending = false;
      if (!lastCtEvent || dragState.active) return;
      var targetEl = lastCtEvent.target && lastCtEvent.target.nodeType === 1 ? lastCtEvent.target : null;
      var overStage = Boolean(targetEl && targetEl.closest && targetEl.closest('#petStage'));
      var bubbleVisible = !document.body.classList.contains('panel-collapsed') && !document.body.classList.contains('panel-closing');
      var overBubble = bubbleVisible && Boolean(targetEl && targetEl.closest && targetEl.closest('#desktopChatBubble'));
      var comicVisible = Boolean(da.el.avatarComicBubbleEl && da.el.avatarComicBubbleEl.classList.contains('show'));
      var overComicBubble = comicVisible && Boolean(targetEl && targetEl.closest && targetEl.closest('#avatarComicBubble'));
      syncElectronClickThrough(!(overStage || overBubble || overComicBubble));
    }

    if (da.supportsClickThrough) {
      syncElectronClickThrough(true);
      document.addEventListener('mouseleave', function () {
        lastCtEvent = null;
        if (!dragState.active) {
          syncElectronClickThrough(true);
        }
      });
    }

    da.el.petStageEl.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      syncElectronClickThrough(false);
      dragState.active = true;
      dragState.moved = false;
      dragState.startScreenX = e.screenX;
      dragState.startScreenY = e.screenY;
      dragState.lastScreenX = e.screenX;
      dragState.lastScreenY = e.screenY;
    });

    window.addEventListener('mousemove', function (e) {
      if (dragState.active) {
        if (da.supportsClickThrough) syncElectronClickThrough(false);
        var totalDx = e.screenX - dragState.startScreenX;
        var totalDy = e.screenY - dragState.startScreenY;
        if (!dragState.moved && (Math.abs(totalDx) > 4 || Math.abs(totalDy) > 4)) {
          dragState.moved = true;
        }
        if (dragState.moved) {
          var stepDx = e.screenX - dragState.lastScreenX;
          var stepDy = e.screenY - dragState.lastScreenY;
          dragState.lastScreenX = e.screenX;
          dragState.lastScreenY = e.screenY;
          if (window.electronPet && typeof window.electronPet.moveWindowBy === 'function') {
            window.electronPet.moveWindowBy(stepDx, stepDy);
          }
        }
        return;
      }
      if (da.supportsClickThrough) {
        lastCtEvent = e;
        if (!ctRafPending) {
          ctRafPending = true;
          window.requestAnimationFrame(flushClickThroughCheck);
        }
      }
    });

    window.addEventListener('mouseup', function (e) {
      if (!dragState.active) return;
      var wasMoved = dragState.moved;
      dragState.active = false;
      dragState.moved = false;
      if (!wasMoved && e.button === 0) {
        da.togglePetChatPanel();
      }
    });
  }


  da.setChatPanelCollapsed = setChatPanelCollapsed;
  da.togglePetChatPanel = togglePetChatPanel;
  da.initDesktopBubbleLayout = initDesktopBubbleLayout;
  da.bindDesktopStageEvents = bindDesktopStageEvents;
})();
