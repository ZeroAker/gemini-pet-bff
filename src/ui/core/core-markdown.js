// 安全 Markdown 渲染（escapeHTML / renderMarkdownSafe）、Toast、剪貼簿、下拉選單關閉與引用跳轉。
// 依賴順序：core-a11y-theme.js 之後，供 core-chat-render.js 與桌面漫畫氣泡共用。
    function escapeHTML(raw) {
      return String(raw === undefined || raw === null ? '' : raw)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function renderMarkdownSafe(rawText) {
      if (!rawText) return '';
      var escaped = escapeHTML(rawText);
      var LF = String.fromCharCode(10);
      var CR = String.fromCharCode(13);
      var BT = String.fromCharCode(96);

      escaped = escaped.split(CR + LF).join(LF).split(CR).join(LF);

      var blockCodeStore = [];
      var inlineCodeStore = [];

      var fenceToken = BT + BT + BT;
      if (escaped.indexOf(fenceToken) >= 0) {
        var fenceParts = escaped.split(fenceToken);
        if (fenceParts.length >= 3) {
          var rebuilt = [];
          for (var fi = 0; fi < fenceParts.length; fi++) {
            if (fi % 2 === 1 && fi < fenceParts.length - 1) {
              var rawBlock = fenceParts[fi];
              var firstLf = rawBlock.indexOf(LF);
              if (firstLf >= 0) {
                var firstLine = rawBlock.slice(0, firstLf).trim();
                if (/^[a-zA-Z0-9_+-]{1,20}$/.test(firstLine)) {
                  rawBlock = rawBlock.slice(firstLf + 1);
                }
              }
              while (rawBlock.indexOf(LF) === 0) {
                rawBlock = rawBlock.slice(1);
              }
              while (rawBlock.length > 0 && rawBlock.charAt(rawBlock.length - 1) === LF) {
                rawBlock = rawBlock.slice(0, -1);
              }
              var bIdx = blockCodeStore.length;
              blockCodeStore.push('<pre class="md-code-block"><code>' + rawBlock + '</code></pre>');
              var prevStr = rebuilt.length > 0 ? rebuilt[rebuilt.length - 1] : '';
              var needLeadLf = prevStr.length > 0 && prevStr.charAt(prevStr.length - 1) !== LF;
              var nextStr = fenceParts[fi + 1] || '';
              var needTrailLf = nextStr.length > 0 && nextStr.charAt(0) !== LF;
              rebuilt.push((needLeadLf ? LF : '') + '@@MD_BLOCK_CODE_' + bIdx + '@@' + (needTrailLf ? LF : ''));
            } else if (fi % 2 === 1 && fi === fenceParts.length - 1) {
              rebuilt[rebuilt.length - 1] = rebuilt[rebuilt.length - 1] + fenceToken + fenceParts[fi];
            } else {
              rebuilt.push(fenceParts[fi]);
            }
          }
          escaped = rebuilt.join('');
        }
      }

      var inlineCodeRe = new RegExp(BT + '([^' + BT + LF + ']+)' + BT, 'g');
      escaped = escaped.replace(inlineCodeRe, function (_, codeContent) {
        var cIdx = inlineCodeStore.length;
        inlineCodeStore.push('<code class="md-inline-code">' + codeContent + '</code>');
        return '@@MD_INLINE_CODE_' + cIdx + '@@';
      });

      var linkStore = [];
      function pushSafeLink(labelHtml, escapedHref) {
        var trimmedHref = String(escapedHref || '').trim();
        if (!/^https?:\/\/[^\s<>"]+$/i.test(trimmedHref)) {
          return labelHtml;
        }
        var lIdx = linkStore.length;
        linkStore.push(
          '<a class="md-link" href="' + trimmedHref + '" target="_blank" rel="noopener noreferrer">' + labelHtml + '</a>'
        );
        return '@@MD_LINK_' + lIdx + '@@';
      }

      escaped = escaped.replace(/\[([^\]\n]{1,140})\]\((https?:\/\/[^\s()<>"]{4,1200})\)/gi, function (_, label, href) {
        return pushSafeLink(label, href);
      });

      escaped = escaped.replace(/(^|[\s(（【「『：:])(https?:\/\/[^\s<>")\]）】」』，。！？；]{4,1200})/gi, function (_, lead, href) {
        var cleanHref = href.replace(/[.,!?;:]+$/, '');
        var trailing = href.slice(cleanHref.length);
        return lead + pushSafeLink(cleanHref, cleanHref) + trailing;
      });

      function formatInline(str) {
        var out = str;
        out = out.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
        out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
        out = out.replace(/\*([^ *][^*]*?[^ *]|[^ *])\*/g, '<em>$1</em>');
        out = out.replace(/@@MD_LINK_([0-9]+)@@/g, function (_, idxStr) {
          var idx = parseInt(idxStr, 10);
          return linkStore[idx] !== undefined ? linkStore[idx] : '';
        });
        out = out.replace(/@@MD_INLINE_CODE_([0-9]+)@@/g, function (_, idxStr) {
          var idx = parseInt(idxStr, 10);
          return inlineCodeStore[idx] !== undefined ? inlineCodeStore[idx] : '';
        });
        return out;
      }

      var lines = escaped.split(LF);
      var tokens = [];
      var listItems = [];

      function flushList() {
        if (listItems.length > 0) {
          tokens.push({
            type: 'block',
            html: '<ul class="md-list">' + listItems.join('') + '</ul>'
          });
          listItems = [];
        }
      }

      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        var trimmed = line.trim();

        var blockCodeMatch = trimmed.match(/^@@MD_BLOCK_CODE_([0-9]+)@@$/);
        if (blockCodeMatch) {
          flushList();
          var bIndex = parseInt(blockCodeMatch[1], 10);
          tokens.push({
            type: 'block',
            html: blockCodeStore[bIndex] || ''
          });
          continue;
        }

        if (/^[ \t]*---+[ \t]*$/.test(line)) {
          flushList();
          tokens.push({
            type: 'block',
            html: '<hr class="md-hr" />'
          });
          continue;
        }

        var headingMatch = line.match(/^[ \t]*(#{1,3})[ \t]+(.+)$/);
        if (headingMatch) {
          flushList();
          var hLevel = headingMatch[1].length;
          var hContent = formatInline(headingMatch[2].trim());
          tokens.push({
            type: 'block',
            html: '<h' + hLevel + ' class="md-heading md-h' + hLevel + '">' + hContent + '</h' + hLevel + '>'
          });
          continue;
        }

        var listMatch = line.match(/^[ \t]*[-*][ \t]+(.+)$/);
        if (listMatch) {
          listItems.push('<li class="md-list-item">' + formatInline(listMatch[1]) + '</li>');
          continue;
        }

        flushList();
        if (trimmed === '') {
          tokens.push({ type: 'empty', html: '' });
        } else {
          tokens.push({ type: 'text', html: formatInline(line) });
        }
      }
      flushList();

      var resultParts = [];
      var textBuffer = [];
      var hasPrevBlock = false;

      function flushTextBuffer(hasNextBlock) {
        if (textBuffer.length === 0) return;
        var startIdx = 0;
        var endIdx = textBuffer.length - 1;
        if (hasPrevBlock && startIdx <= endIdx && textBuffer[startIdx].type === 'empty') {
          startIdx++;
        }
        if (hasNextBlock && endIdx >= startIdx && textBuffer[endIdx].type === 'empty') {
          endIdx--;
        }
        if (startIdx <= endIdx) {
          var segs = [];
          for (var ti = startIdx; ti <= endIdx; ti++) {
            segs.push(textBuffer[ti].html);
          }
          resultParts.push(segs.join('<br />'));
        }
        textBuffer = [];
      }

      for (var k = 0; k < tokens.length; k++) {
        var tk = tokens[k];
        if (tk.type === 'block') {
          flushTextBuffer(true);
          resultParts.push(tk.html);
          hasPrevBlock = true;
        } else {
          textBuffer.push(tk);
        }
      }
      flushTextBuffer(false);

      return resultParts.join('');
    }

    var chatToastTimer = null;
    function showChatToast(msg) {
      if (!msg) return;
      var desktopBubbleEl = document.getElementById('desktopChatBubble');
      var isDesktopHost = Boolean(desktopBubbleEl && document.body.classList.contains('mode-desktop'));
      var hostEl = isDesktopHost ? desktopBubbleEl : document.body;
      var toastEl = document.getElementById('chatActionToast');
      if (!toastEl) {
        toastEl = document.createElement('div');
        toastEl.id = 'chatActionToast';
        toastEl.className = 'chat-action-toast';
        toastEl.setAttribute('role', 'status');
        toastEl.setAttribute('aria-live', 'polite');
        toastEl.setAttribute('aria-atomic', 'true');
      }
      if (toastEl.parentNode !== hostEl) {
        hostEl.appendChild(toastEl);
      }
      if (chatEl) {
        if (isDesktopHost) {
          var desktopBottomInset = Math.max(12, hostEl.clientHeight - (chatEl.offsetTop + chatEl.offsetHeight) + 12);
          toastEl.style.bottom = desktopBottomInset + 'px';
        } else {
          var chatRect = chatEl.getBoundingClientRect();
          var webBottomInset = Math.max(12, Math.round(window.innerHeight - chatRect.bottom + 12));
          toastEl.style.bottom = webBottomInset + 'px';
        }
      }
      toastEl.textContent = String(msg);
      toastEl.classList.add('show');
      if (chatToastTimer) clearTimeout(chatToastTimer);
      chatToastTimer = setTimeout(function () {
        toastEl.classList.remove('show');
      }, 1900);
    }

    function copyTextToClipboard(text) {
      var val = String(text || '');
      if (!val) return Promise.resolve(false);
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        return navigator.clipboard.writeText(val).then(function () { return true; }).catch(function () { return false; });
      }
      try {
        var ta = document.createElement('textarea');
        ta.value = val;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return Promise.resolve(Boolean(ok));
      } catch (e) {
        return Promise.resolve(false);
      }
    }

    function closeAllMsgDropdowns() {
      var openMenus = document.querySelectorAll('.msg-dropdown-menu');
      for (var i = 0; i < openMenus.length; i++) {
        openMenus[i].remove();
      }
      var openMsgs = document.querySelectorAll('.msg.menu-open');
      for (var j = 0; j < openMsgs.length; j++) {
        openMsgs[j].classList.remove('menu-open');
      }
    }

    function scrollToQuotedTarget(reactionId, msgTs) {
      if (!chatEl) return;
      var target = null;
      if (reactionId) {
        target = chatEl.querySelector('.msg[data-reaction-id="' + String(reactionId).replace(/"/g, '') + '"]');
      }
      if (!target && msgTs) {
        target = chatEl.querySelector('.msg[data-msg-ts="' + String(msgTs).replace(/"/g, '') + '"]');
      }
      if (!target) return;
      try {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (e) {
        target.scrollIntoView();
      }
      target.classList.remove('quote-highlight');
      void target.offsetWidth;
      target.classList.add('quote-highlight');
      setTimeout(function () {
        target.classList.remove('quote-highlight');
      }, 1700);
    }

