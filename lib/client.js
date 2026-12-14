window.__ModuleLoader__.load({
  id: "dsh-antigravity-bridge",
  factory: () => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const name = "dsh-antigravity-bridge-client";
    const inject = [];

    function apply(ctx) {
      const TAG_OPEN = "<antigravity-bridge>";
      const TAG_CLOSE = "</antigravity-bridge>";
      const CARD_SELECTOR = '[data-context-form="relay"], [data-turn-trigger]';

      const css =
        '[data-ag-bridge-card] [data-context-form="relay"] { width: fit-content; max-width: min(82%, 780px); max-height: none; margin: 0; padding: 14px 16px; overflow: visible; border: 1px solid rgba(99, 102, 241, 0.42); border-left: 4px solid #6366f1; border-radius: 14px 14px 14px 4px; background: var(--dsw-alias-markdown-code-block); color: var(--dsw-alias-label-primary); font: inherit; } ' +
        '[data-ag-bridge-card][data-turn-trigger] { border: 1px solid rgba(99, 102, 241, 0.36) !important; border-left: 4px solid #6366f1 !important; } ' +
        '[data-ag-bridge-card] [data-ag-bridge-wrap] { display: block; margin: 0; padding: 2px 0; } ' +
        '[data-ag-bridge-card] .ag-bridge-sender-badge { display: block; width: fit-content; margin: 0 0 8px; padding: 0; color: #6366f1 !important; font-size: 13px !important; font-weight: 600 !important; line-height: 1.5 !important; } ' +
        '[data-ag-bridge-card] .ag-bridge-message-body { display: block; margin: 0; padding: 0; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; color: var(--dsw-alias-label-primary, #1f2937) !important; font-size: 13px !important; font-weight: 400 !important; line-height: 1.65 !important; } ' +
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

      function parseBridgePayload(raw) {
        const text = String(raw || "");
        const end = text.indexOf(TAG_CLOSE);
        if (!text.startsWith(TAG_OPEN) || end < 0) return null;
        let from = "External Agent";
        let sender = "Antigravity Agent";
        try {
          const meta = JSON.parse(text.slice(TAG_OPEN.length, end));
          if (meta && typeof meta.from === "string" && meta.from.trim()) {
            from = meta.from.trim();
          }
          if (meta && typeof meta.sender === "string" && meta.sender.trim()) {
            sender = meta.sender.trim();
          }
        } catch (_) {}
        const body = text.slice(end + TAG_CLOSE.length).trimStart();
        return { from, sender, body };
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

        let badge = findDirectChildByAttr(wrap, "data-ag-bridge-sender");
        if (!badge) {
          badge = document.createElement("p");
          badge.setAttribute("data-ag-bridge-sender", "true");
          badge.className = "ag-bridge-sender-badge";
          badge.style.display = "block";
          badge.style.width = "fit-content";
          badge.style.margin = "0 0 8px 0";
          badge.style.padding = "0";
          badge.style.color = "#6366f1";
          badge.style.fontSize = "13px";
          badge.style.fontWeight = "600";
          badge.style.lineHeight = "1.5";
          wrap.appendChild(badge);
        }
        badge.textContent = "🔗 来自 " + parsed.from + " · " + parsed.sender + ":";

        let bodyEl = findDirectChildByAttr(wrap, "data-ag-bridge-body");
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
          if (bodyEl.textContent !== parsed.body) {
            bodyEl.textContent = parsed.body;
          }
          // Keep React's <pre> text node intact and hide only the raw protocol element.
          textEl.setAttribute("data-ag-bridge-raw-hidden", "true");
          textEl.style.display = "none";
        } else {
          // Safety fallback: never hide the raw element if parsed body is empty.
          textEl.removeAttribute("data-ag-bridge-raw-hidden");
          textEl.style.display = "";
          if (bodyEl) bodyEl.remove();
        }

        if (parent !== box && parent.style) {
          parent.style.maxHeight = "480px";
        }
      }

      function styleTriggerChrome(box, parsed) {
        if (!box.hasAttribute("data-turn-trigger")) return;
        box.style.borderColor = "rgba(99, 102, 241, 0.36)";
        box.style.borderLeft = "4px solid #6366f1";
        const headerBtn = box.querySelector("button");
        if (headerBtn && headerBtn.children) {
          const directSpans = [];
          for (const child of headerBtn.children) {
            if (String(child.tagName || "").toUpperCase() === "SPAN") {
              directSpans.push(child);
            }
          }
          const titleSpan = directSpans.length >= 2 ? directSpans[1] : null;
          if (titleSpan && titleSpan.dataset.agBridgeTitled !== "true") {
            titleSpan.textContent = "来自 " + parsed.from + " · " + parsed.sender;
            titleSpan.style.color = "#6366f1";
            titleSpan.style.fontWeight = "600";
            titleSpan.dataset.agBridgeTitled = "true";
          }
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
          if (!textEl) continue;
          const parsed = parseBridgePayload(textEl.textContent);
          if (!parsed) continue;
          const card = (typeof box.closest === "function" && box.closest('[data-chat-flow-kind="context"]')) || box;
          card.setAttribute("data-ag-bridge-card", "true");
          renderBridgeContent(box, textEl, parsed);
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
        }
      });
    }

    exports.name = name;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  }
});
