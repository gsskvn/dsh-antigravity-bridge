window.__ModuleLoader__.load({
  id: "dsh-antigravity-bridge",
  factory: () => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const name = "dsh-antigravity-bridge-client";
    const inject = [];

    function apply(ctx) {
      const EXT_OPEN = "<antigravity-bridge>";
      const EXT_CLOSE = "</antigravity-bridge>";
      const PEER_OPEN = "<dsh-peer-bridge>";
      const PEER_CLOSE = "</dsh-peer-bridge>";
      const CARD_SELECTOR = '[data-context-form="relay"], [data-turn-trigger]';
      const TRUNCATE_MAX_CHARS = 180;
      const TRUNCATE_MAX_LINES = 4;
      const HEADER_PREVIEW_MAX_CHARS = 40;

      const THEMES = {
        purple: {
          theme: "purple",
          accent: "#6366f1",
          border: "rgba(99, 102, 241, 0.42)",
          triggerBorder: "rgba(99, 102, 241, 0.36)",
        },
        orange: {
          theme: "orange",
          accent: "#ea580c",
          border: "rgba(234, 88, 12, 0.42)",
          triggerBorder: "rgba(234, 88, 12, 0.36)",
        },
        blue: {
          theme: "blue",
          accent: "#2563eb",
          border: "rgba(37, 99, 235, 0.42)",
          triggerBorder: "rgba(37, 99, 235, 0.36)",
        },
        green: {
          theme: "green",
          accent: "#10a37f",
          border: "rgba(16, 163, 127, 0.42)",
          triggerBorder: "rgba(16, 163, 127, 0.36)",
        },
      };

      const css =
        '[data-ag-bridge-card] [data-context-form="relay"] { width: fit-content; max-width: min(82%, 780px); max-height: none; margin: 0; padding: 14px 16px; overflow: visible; border: 1px solid var(--ag-bridge-border, rgba(99, 102, 241, 0.42)); border-left: 4px solid var(--ag-bridge-accent, #6366f1); border-radius: 14px 14px 14px 4px; background: var(--dsw-alias-markdown-code-block); color: var(--dsw-alias-label-primary); font: inherit; } ' +
        '[data-ag-bridge-card][data-turn-trigger] { border: 1px solid var(--ag-bridge-trigger-border, rgba(99, 102, 241, 0.36)) !important; border-left: 4px solid var(--ag-bridge-accent, #6366f1) !important; } ' +
        '[data-ag-bridge-card][data-ag-bridge-theme="purple"] { --ag-bridge-accent: #6366f1; --ag-bridge-border: rgba(99, 102, 241, 0.42); --ag-bridge-trigger-border: rgba(99, 102, 241, 0.36); } ' +
        '[data-ag-bridge-card][data-ag-bridge-theme="orange"] { --ag-bridge-accent: #ea580c; --ag-bridge-border: rgba(234, 88, 12, 0.42); --ag-bridge-trigger-border: rgba(234, 88, 12, 0.36); } ' +
        '[data-ag-bridge-card][data-ag-bridge-theme="blue"] { --ag-bridge-accent: #2563eb; --ag-bridge-border: rgba(37, 99, 235, 0.42); --ag-bridge-trigger-border: rgba(37, 99, 235, 0.36); } ' +
        '[data-ag-bridge-card][data-ag-bridge-theme="green"] { --ag-bridge-accent: #10a37f; --ag-bridge-border: rgba(16, 163, 127, 0.42); --ag-bridge-trigger-border: rgba(16, 163, 127, 0.36); } ' +
        '[data-ag-bridge-card] [data-ag-bridge-wrap] { display: block; margin: 0; padding: 2px 0; } ' +
        '[data-ag-bridge-card] .ag-bridge-sender-badge { display: block; width: fit-content; margin: 0 0 8px; padding: 0; color: var(--ag-bridge-accent, #6366f1) !important; font-size: 13px !important; font-weight: 600 !important; line-height: 1.5 !important; } ' +
        '[data-ag-bridge-card] .ag-bridge-message-body { display: block; margin: 0; padding: 0; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; color: var(--dsw-alias-label-primary, #1f2937) !important; font-size: 13px !important; font-weight: 400 !important; line-height: 1.65 !important; } ' +
        '[data-ag-bridge-card] [data-ag-bridge-expand-btn] { display: inline-flex; align-items: center; gap: 4px; margin-top: 8px; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--ag-bridge-border, rgba(99, 102, 241, 0.42)); background: transparent; color: var(--ag-bridge-accent, #6366f1); font-size: 12px; font-weight: 500; line-height: 1.4; cursor: pointer; } ' +
        '[data-ag-bridge-card] [data-ag-bridge-expand-btn]:hover { opacity: 0.82; } ' +
        '[data-ag-bridge-card] [data-ag-bridge-header-preview] { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-secondary, #6b7280); font-size: 12px; font-weight: 400; } ' +
        '[data-ag-bridge-card] [data-context-text][data-ag-bridge-raw-hidden="true"] { display: none !important; }';

      const styleTag = document.createElement("style");
      styleTag.setAttribute("data-plugin", name);
      styleTag.textContent = css;

      function ensureStyle() {
        if (document.head && !styleTag.isConnected) {
          document.head.appendChild(styleTag);
        }
      }

      function findDirectChildByAttr(parent, attr) {
        if (!parent || !parent.children) return null;
        for (const child of parent.children) {
          if (typeof child.hasAttribute === "function" && child.hasAttribute(attr)) {
            return child;
          }
        }
        return null;
      }

      function resolveBrandTheme(kind, from, sender) {
        if (kind === "peer") return THEMES.blue;
        const haystack = (String(from || "") + " " + String(sender || "")).toLowerCase();
        if (haystack.includes("claude") || haystack.includes("anthropic")) {
          return THEMES.orange;
        }
        if (haystack.includes("codex") || haystack.includes("openai") || haystack.includes("chatgpt")) {
          return THEMES.green;
        }
        return THEMES.purple;
      }

      function makeHeaderPreview(body) {
        const flat = String(body || "").replace(/\s+/g, " ").trim();
        if (!flat) return "";
        if (flat.length <= HEADER_PREVIEW_MAX_CHARS) return flat;
        return flat.slice(0, HEADER_PREVIEW_MAX_CHARS) + "…";
      }

      function truncateBodyText(body) {
        const text = String(body || "");
        const lines = text.split("\n");
        const tooManyLines = lines.length > TRUNCATE_MAX_LINES;
        const tooManyChars = text.length > TRUNCATE_MAX_CHARS;
        if (!tooManyLines && !tooManyChars) {
          return { truncated: false, preview: text };
        }
        let preview = tooManyLines ? lines.slice(0, TRUNCATE_MAX_LINES).join("\n") : text;
        if (preview.length > TRUNCATE_MAX_CHARS) {
          preview = preview.slice(0, TRUNCATE_MAX_CHARS).trimEnd();
        }
        return { truncated: true, preview: preview.replace(/[….\s]+$/, "") + "…" };
      }

      function readTriggerPayloadFromFiber(el) {
        if (!el || typeof el !== "object") return null;
        try {
          const keys = Object.keys(el);
          let fiberKey = null;
          for (const k of keys) {
            if (k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$")) {
              fiberKey = k;
              break;
            }
          }
          if (!fiberKey) return null;
          let cur = el[fiberKey];
          for (let depth = 0; depth < 8 && cur; depth++) {
            const nodeData = cur.memoizedProps && cur.memoizedProps.node && cur.memoizedProps.node.data;
            if (nodeData && Array.isArray(nodeData.content)) {
              const parts = [];
              for (const part of nodeData.content) {
                if (part && part.type === "text" && typeof part.text === "string") {
                  parts.push(part.text);
                }
              }
              if (parts.length > 0) return parts.join("\n");
            }
            cur = cur.return;
          }
        } catch (_) {}
        return null;
      }

      function parseBridgePayload(raw) {
        const text = String(raw || "");
        if (text.startsWith(EXT_OPEN)) {
          const end = text.indexOf(EXT_CLOSE);
          if (end < 0) return null;
          let from = "External Agent";
          let sender = "Antigravity Agent";
          try {
            const meta = JSON.parse(text.slice(EXT_OPEN.length, end));
            if (meta && typeof meta.from === "string" && meta.from.trim()) {
              from = meta.from.trim();
            }
            if (meta && typeof meta.sender === "string" && meta.sender.trim()) {
              sender = meta.sender.trim();
            }
          } catch (_) {}
          const body = text.slice(end + EXT_CLOSE.length).trimStart();
          const palette = resolveBrandTheme("external", from, sender);
          return {
            kind: "external",
            from,
            sender,
            body,
            headerPreview: makeHeaderPreview(body),
            palette,
            headerTitle: "来自 " + from + " · " + sender,
            badgeText: "🔗 来自 " + from + " · " + sender + ":",
          };
        }

        if (text.startsWith(PEER_OPEN)) {
          const end = text.indexOf(PEER_CLOSE);
          if (end < 0) return null;
          let fromTitle = "DSH 会话";
          let waitForReply = true;
          try {
            const meta = JSON.parse(text.slice(PEER_OPEN.length, end));
            if (meta && typeof meta.fromTitle === "string" && meta.fromTitle.trim()) {
              fromTitle = meta.fromTitle.trim();
            } else if (meta && typeof meta.fromSessionId === "string" && meta.fromSessionId.trim()) {
              fromTitle = meta.fromSessionId.trim();
            }
            if (meta && typeof meta.waitForReply === "boolean") {
              waitForReply = meta.waitForReply;
            }
          } catch (_) {}
          const body = text.slice(end + PEER_CLOSE.length).trimStart();
          const palette = resolveBrandTheme("peer", "DSH", fromTitle);
          return {
            kind: "peer",
            from: "DSH 会话",
            sender: fromTitle,
            body,
            headerPreview: makeHeaderPreview(body),
            palette,
            headerTitle: "来自 DSH 会话 · " + fromTitle,
            badgeText:
              "💬 来自 DSH 会话 · " + fromTitle + (waitForReply === false ? "（异步通知）:" : ":"),
          };
        }

        return null;
      }

      function syncBodyDisplay(wrap, bodyEl, expandBtn, parent, box, parsed) {
        const { truncated, preview } = truncateBodyText(parsed.body);
        const isExpanded = wrap.dataset.agBridgeBodyExpanded === "true";

        if (!truncated) {
          if (bodyEl.textContent !== parsed.body) bodyEl.textContent = parsed.body;
          if (expandBtn) expandBtn.remove();
          if (parent !== box && parent.style) parent.style.maxHeight = "none";
          return;
        }

        const nextText = isExpanded ? parsed.body : preview;
        if (bodyEl.textContent !== nextText) bodyEl.textContent = nextText;

        let btn = expandBtn;
        if (!btn) {
          btn = document.createElement("button");
          btn.setAttribute("type", "button");
          btn.setAttribute("data-ag-bridge-expand-btn", "true");
          btn.style.display = "inline-flex";
          btn.style.alignItems = "center";
          btn.style.gap = "4px";
          btn.style.marginTop = "8px";
          btn.style.padding = "3px 10px";
          btn.style.borderRadius = "999px";
          btn.style.background = "transparent";
          btn.style.fontSize = "12px";
          btn.style.fontWeight = "500";
          btn.style.lineHeight = "1.4";
          btn.style.cursor = "pointer";
          if (typeof btn.addEventListener === "function") {
            btn.addEventListener("click", function (ev) {
              if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
              wrap.dataset.agBridgeBodyExpanded =
                wrap.dataset.agBridgeBodyExpanded === "true" ? "false" : "true";
              const latest = wrap._agBridgeParsed || parsed;
              syncBodyDisplay(wrap, bodyEl, btn, parent, box, latest);
            });
          }
          wrap.appendChild(btn);
        }
        btn.style.border = "1px solid " + parsed.palette.border;
        btn.style.color = parsed.palette.accent;
        btn.textContent = isExpanded
          ? "收起部分内容 ▴"
          : "展开全部内容（共 " + parsed.body.length + " 字）▾";
        if (parent !== box && parent.style) {
          parent.style.maxHeight = isExpanded ? "none" : "480px";
        }
      }

      function renderBridgeContent(box, textEl, parsed) {
        const parent = textEl.parentElement || box;
        let wrap = findDirectChildByAttr(parent, "data-ag-bridge-wrap");
        if (!wrap) {
          wrap = document.createElement("div");
          wrap.setAttribute("data-ag-bridge-wrap", "true");
          wrap.style.display = "block";
          wrap.style.margin = "0";
          wrap.style.padding = "2px 0";
          if (textEl.parentElement) {
            textEl.parentElement.insertBefore(wrap, textEl);
          } else {
            box.prepend(wrap);
          }
        }
        wrap._agBridgeParsed = parsed;

        let badge = findDirectChildByAttr(wrap, "data-ag-bridge-sender");
        if (!badge) {
          badge = document.createElement("p");
          badge.setAttribute("data-ag-bridge-sender", "true");
          badge.className = "ag-bridge-sender-badge";
          badge.style.display = "block";
          badge.style.width = "fit-content";
          badge.style.margin = "0 0 8px 0";
          badge.style.padding = "0";
          badge.style.fontSize = "13px";
          badge.style.fontWeight = "600";
          badge.style.lineHeight = "1.5";
          wrap.appendChild(badge);
        }
        badge.style.color = parsed.palette.accent;
        badge.textContent = parsed.badgeText;

        let bodyEl = findDirectChildByAttr(wrap, "data-ag-bridge-body");
        let expandBtn = findDirectChildByAttr(wrap, "data-ag-bridge-expand-btn");
        if (parsed.body.length > 0) {
          if (!bodyEl) {
            bodyEl = document.createElement("div");
            bodyEl.setAttribute("data-ag-bridge-body", "true");
            bodyEl.className = "ag-bridge-message-body";
            bodyEl.style.display = "block";
            bodyEl.style.margin = "0";
            bodyEl.style.padding = "0";
            bodyEl.style.whiteSpace = "pre-wrap";
            bodyEl.style.overflowWrap = "anywhere";
            bodyEl.style.wordBreak = "break-word";
            bodyEl.style.color = "var(--dsw-alias-label-primary, #1f2937)";
            bodyEl.style.fontSize = "13px";
            bodyEl.style.fontWeight = "400";
            bodyEl.style.lineHeight = "1.65";
            wrap.appendChild(bodyEl);
          }
          syncBodyDisplay(wrap, bodyEl, expandBtn, parent, box, parsed);
          // Keep React's <pre> text node intact and hide only the raw protocol element.
          textEl.setAttribute("data-ag-bridge-raw-hidden", "true");
          textEl.style.display = "none";
        } else {
          // Safety fallback: never hide the raw element if parsed body is empty.
          textEl.removeAttribute("data-ag-bridge-raw-hidden");
          textEl.style.display = "";
          if (bodyEl) bodyEl.remove();
          if (expandBtn) expandBtn.remove();
        }
      }

      function styleTriggerChrome(box, parsed) {
        if (!box.hasAttribute("data-turn-trigger")) return;
        box.style.borderColor = parsed.palette.triggerBorder;
        box.style.borderLeft = "4px solid " + parsed.palette.accent;
        const headerBtn = box.querySelector("button");
        if (!headerBtn || !headerBtn.children) return;

        const directSpans = [];
        let timeEl = null;
        for (const child of headerBtn.children) {
          const tag = String(child.tagName || "").toUpperCase();
          if (tag === "SPAN" && !child.hasAttribute("data-ag-bridge-header-preview")) {
            directSpans.push(child);
          } else if (tag === "TIME" && !timeEl) {
            timeEl = child;
          }
        }
        const titleSpan = directSpans.length >= 2 ? directSpans[1] : null;
        if (titleSpan) {
          if (titleSpan.dataset.agBridgeTitle !== parsed.headerTitle) {
            titleSpan.textContent = parsed.headerTitle;
            titleSpan.dataset.agBridgeTitle = parsed.headerTitle;
            titleSpan.dataset.agBridgeTitled = "true";
          }
          titleSpan.style.color = parsed.palette.accent;
          titleSpan.style.fontWeight = "600";
          if (parsed.headerPreview) {
            titleSpan.style.flex = "0 0 auto";
          }
        }

        let previewEl = findDirectChildByAttr(headerBtn, "data-ag-bridge-header-preview");
        if (parsed.headerPreview) {
          if (!previewEl) {
            previewEl = document.createElement("span");
            previewEl.setAttribute("data-ag-bridge-header-preview", "true");
            previewEl.style.flex = "1 1 auto";
            previewEl.style.minWidth = "0";
            previewEl.style.overflow = "hidden";
            previewEl.style.textOverflow = "ellipsis";
            previewEl.style.whiteSpace = "nowrap";
            previewEl.style.fontSize = "12px";
            previewEl.style.fontWeight = "400";
            previewEl.style.color = "var(--dsw-alias-label-secondary, #6b7280)";
            if (timeEl) headerBtn.insertBefore(previewEl, timeEl);
            else headerBtn.appendChild(previewEl);
          }
          const previewText = "· " + parsed.headerPreview;
          if (previewEl.textContent !== previewText) {
            previewEl.textContent = previewText;
          }
        } else if (previewEl) {
          previewEl.remove();
        }

        // Auto-expand ONLY verified bridge cards once when initially collapsed.
        if (
          headerBtn.getAttribute("aria-expanded") === "false" &&
          box.dataset.agBridgeAutoOpened !== "true" &&
          typeof headerBtn.click === "function"
        ) {
          box.dataset.agBridgeAutoOpened = "true";
          setTimeout(function () {
            if (headerBtn.getAttribute("aria-expanded") === "false") {
              headerBtn.click();
            }
          }, 0);
        }
      }

      function decorate(root) {
        if (!root) return;
        const elRoot = typeof root.matches === "function" ? root : root.parentElement;
        if (!elRoot) return;
        if (typeof elRoot.closest === "function" && elRoot.closest("[data-ag-bridge-wrap]")) return;

        ensureStyle();

        const candidates = [];
        if (typeof elRoot.matches === "function" && elRoot.matches(CARD_SELECTOR)) {
          candidates.push(elRoot);
        }
        const owner = typeof elRoot.closest === "function" ? elRoot.closest(CARD_SELECTOR) : null;
        if (owner && !candidates.includes(owner)) candidates.push(owner);
        if (typeof elRoot.querySelectorAll === "function") {
          for (const el of elRoot.querySelectorAll(CARD_SELECTOR)) {
            if (!candidates.includes(el)) candidates.push(el);
          }
        }

        for (const box of candidates) {
          const textEl = box.querySelector("[data-context-text]");
          const rawText = textEl ? textEl.textContent : readTriggerPayloadFromFiber(box);
          if (!rawText) continue;
          const parsed = parseBridgePayload(rawText);
          if (!parsed) continue;
          const card = (typeof box.closest === "function" && box.closest('[data-chat-flow-kind="context"]')) || box;
          card.setAttribute("data-ag-bridge-card", "true");
          card.setAttribute("data-ag-bridge-theme", parsed.palette.theme);
          if (textEl) {
            renderBridgeContent(box, textEl, parsed);
          }
          styleTriggerChrome(box, parsed);
        }
      }

      ensureStyle();
      decorate(document.body);

      const observer = new MutationObserver(function (records) {
        for (const rec of records) {
          if (rec.type === "characterData") {
            decorate(rec.target);
          } else {
            for (const node of rec.addedNodes) decorate(node);
          }
        }
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });

      ctx.effect(() => () => {
        observer.disconnect();
        styleTag.remove();
        if (document.body && typeof document.body.querySelectorAll === "function") {
          for (const rawEl of document.body.querySelectorAll('[data-ag-bridge-raw-hidden="true"]')) {
            rawEl.removeAttribute("data-ag-bridge-raw-hidden");
            rawEl.style.display = "";
          }
          for (const wrap of document.body.querySelectorAll("[data-ag-bridge-wrap]")) {
            wrap.remove();
          }
          for (const preview of document.body.querySelectorAll("[data-ag-bridge-header-preview]")) {
            preview.remove();
          }
          for (const card of document.body.querySelectorAll("[data-ag-bridge-card]")) {
            card.removeAttribute("data-ag-bridge-card");
            card.removeAttribute("data-ag-bridge-theme");
          }
        }
      });
    }

    exports.name = name;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  }
});
