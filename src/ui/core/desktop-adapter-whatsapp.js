/* [DESKTOP-ADAPTER-ONLY] Do not modify during standard Web Self-Upgrade */
// Electron WhatsApp 連線狀態介面、通知文案格式化、IPC 事件綁定與輪詢備援。
// 依賴順序：desktop-adapter-stage.js 之後。
(function () {
  var da = window.__petDaInternal;
  var isPollingWaAlerts = false;

  function hasElectronWhatsApp() {
    return Boolean(
      da.isGenuineElectronClient() &&
      typeof window.electronPet.waConnect === 'function'
    );
  }

  function renderWaStatus(payload) {
    if (!da.el.waSettingsSectionEl || !payload) return;
    var status = payload.status || 'disconnected';
    if (da.el.waStatusBadgeEl) {
      da.el.waStatusBadgeEl.className = 'wa-status-badge';
      if (status === 'connected') {
        da.el.waStatusBadgeEl.classList.add('connected');
        da.el.waStatusBadgeEl.textContent = '已連線';
      } else if (status === 'qr') {
        da.el.waStatusBadgeEl.classList.add('qr');
        da.el.waStatusBadgeEl.textContent = '等待掃碼';
      } else if (status === 'connecting') {
        da.el.waStatusBadgeEl.textContent = '連線中...';
      } else {
        da.el.waStatusBadgeEl.textContent = '未連結';
      }
    }
    if (da.el.waStatusDetailEl) {
      if (status === 'connected') {
        da.el.waStatusDetailEl.textContent = '已連結 WhatsApp' + (payload.accountName ? '（' + payload.accountName + '）' : '') + '，有新私訊或群組 Tag / 回覆時會自動於桌寵氣泡提示。';
      } else if (status === 'qr') {
        da.el.waStatusDetailEl.textContent = '請用手機 WhatsApp「設定 > 已連結裝置」掃描下方 QR Code：';
      } else if (status === 'connecting') {
        da.el.waStatusDetailEl.textContent = '正在建立 WhatsApp 連線，請稍候...';
      } else {
        da.el.waStatusDetailEl.textContent = payload.error
          ? ('連線失敗：' + payload.error)
          : '點擊下方按鈕產生 QR Code，用手機 WhatsApp 掃描即可接收私訊與群組 Tag / 回覆提示。';
      }
    }
    if (da.el.waQrWrapEl && da.el.waQrImgEl) {
      if (status === 'qr' && payload.qrDataUrl) {
        da.el.waQrImgEl.src = payload.qrDataUrl;
        da.el.waQrWrapEl.style.display = 'flex';
      } else {
        da.el.waQrImgEl.removeAttribute('src');
        da.el.waQrWrapEl.style.display = 'none';
      }
    }
    if (da.el.waConnectBtnEl) {
      da.el.waConnectBtnEl.style.display = status === 'connected' ? 'none' : 'inline-flex';
      da.el.waConnectBtnEl.disabled = status === 'connecting';
      da.el.waConnectBtnEl.textContent = status === 'qr' ? '重新整理 QR' : '連結 WhatsApp';
    }
    if (da.el.waDisconnectBtnEl) {
      da.el.waDisconnectBtnEl.style.display = (status === 'connected' || status === 'qr' || status === 'connecting') ? 'inline-flex' : 'none';
    }
  }

  function formatWhatsAppAlertsText(alerts) {
    if (!Array.isArray(alerts) || alerts.length === 0) return '';
    if (alerts.length === 1) {
      var a = alerts[0];
      var sender = a.sender || '有人';
      var groupPart = a.group_name ? '喺「' + a.group_name + '」' : '喺群組';
      if (a.type === 'group_mention') {
        return '💬 WhatsApp：**' + sender + '** ' + groupPart + 'tag 咗你！';
      }
      if (a.type === 'group_reply') {
        return '💬 WhatsApp：**' + sender + '** ' + groupPart + '回覆咗你！';
      }
      return '💬 WhatsApp：**' + sender + '** 搵你！';
    }
    var seenSenders = [];
    for (var i = 0; i < alerts.length; i++) {
      var s = alerts[i] && alerts[i].sender ? alerts[i].sender : '有人';
      if (seenSenders.indexOf(s) < 0) seenSenders.push(s);
      if (seenSenders.length >= 2) break;
    }
    var whoText = seenSenders.map(function (name) { return '**' + name + '**'; }).join('、');
    return '💬 WhatsApp：' + whoText + ' 等搵你（共 ' + alerts.length + ' 則）！';
  }

  function initElectronWhatsAppUi() {
    if (!da.hasElectronWhatsApp() || !da.el.waSettingsSectionEl) return;
    da.el.waSettingsSectionEl.style.display = 'block';

    if (da.el.waConnectBtnEl) {
      da.el.waConnectBtnEl.onclick = function () {
        da.renderWaStatus({ status: 'connecting' });
        window.electronPet.waConnect();
      };
    }
    if (da.el.waDisconnectBtnEl) {
      da.el.waDisconnectBtnEl.onclick = function () {
        window.electronPet.waDisconnect();
      };
    }
    if (typeof window.electronPet.onWaStatus === 'function') {
      window.electronPet.onWaStatus(da.renderWaStatus);
    }
    if (typeof window.electronPet.onWaAlert === 'function') {
      window.electronPet.onWaAlert(function (alertItem) {
        if (!alertItem || !da.desktopModeActive) return;
        var msgText = formatWhatsAppAlertsText([alertItem]);
        if (!msgText) return;
        if (typeof setPetMood === 'function') setPetMood('caring');
        if (typeof triggerAvatarBounce === 'function') triggerAvatarBounce();
        if (da.isDesktopChatBubbleClosed()) {
          da.showAvatarComicBubble(msgText, null);
        }
      });
    }
    if (typeof window.electronPet.waGetStatus === 'function') {
      Promise.resolve(window.electronPet.waGetStatus()).then(da.renderWaStatus).catch(function () {});
    }
  }

  async function pollWhatsAppAlerts() {
    if (!da.desktopModeActive || isPollingWaAlerts || da.hasElectronWhatsApp()) return;
    if (!da.isDesktopChatBubbleClosed()) return;
    var cfg = typeof getConfig === 'function' ? getConfig() : null;
    if (!cfg || !cfg.token) return;

    isPollingWaAlerts = true;
    try {
      var res = await fetch('/v1/pet/whatsapp/alerts?uid=' + encodeURIComponent(cfg.uid), {
        headers: { 'Authorization': 'Bearer ' + cfg.token }
      });
      var data = await res.json();
      if (!data || !data.ok || !Array.isArray(data.alerts) || data.alerts.length === 0) return;

      var msgText = formatWhatsAppAlertsText(data.alerts);
      if (!msgText) return;

      if (typeof setPetMood === 'function') setPetMood('caring');
      if (typeof triggerAvatarBounce === 'function') triggerAvatarBounce();
      da.showAvatarComicBubble(msgText, null);

      var ackIds = data.alerts.map(function (item) { return item.id; }).filter(Boolean);
      await fetch('/v1/pet/whatsapp/alerts/ack', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + cfg.token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ uid: cfg.uid, ids: ackIds })
      });
    } catch (e) {} finally {
      isPollingWaAlerts = false;
    }
  }


  da.hasElectronWhatsApp = hasElectronWhatsApp;
  da.renderWaStatus = renderWaStatus;
  da.initElectronWhatsAppUi = initElectronWhatsAppUi;
})();
