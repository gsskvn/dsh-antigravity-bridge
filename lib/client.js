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

      function stripBridgeHeader(textEl) {
        const raw = String(textEl.textContent || "");
        const end = raw.indexOf(TAG_CLOSE);
        if (!raw.startsWith(TAG_OPEN) || end < 0) return null;
        let from = "External Agent";
        let sender = "Antigravity Agent";
        try {
          const meta = JSON.parse(raw.slice(TAG_OPEN.length, end));
          if (meta && typeof meta.from === "string" && meta.from.trim()) {
            from = meta.from.trim();
          }
          if (meta && typeof meta.sender === "string" && meta.sender.trim()) {
            sender = meta.sender.trim();
          }
        } catch (_) {}
        if (textEl.dataset.agBridgeParsed !== "true") {
          textEl.textContent = raw.slice(end + TAG_CLOSE.length).trimStart();
          textEl.dataset.agBridgeParsed = "true";
          textEl.dataset.agBridgeFrom = from;
          textEl.dataset.agBridgeSender = sender;
        }
        return {
          from: textEl.dataset.agBridgeFrom || from,
          sender: textEl.dataset.agBridgeSender || sender
        };
      }

      function ensureBadge(container, from, sender) {
        let badge = container.querySelector("[data-ag-bridge-sender]");
        if (badge === null) {
          badge = document.createElement("p");
          badge.setAttribute("data-ag-bridge-sender", "");
          badge.className = "ag-bridge-sender-badge";
          const textEl = container.querySelector("[data-context-text]");
          if (textEl && textEl.parentElement) {
            textEl.parentElement.insertBefore(badge, textEl);
          } else {
            container.prepend(badge);
          }
        }
        badge.textContent = "🔗 来自 " + from + " · " + sender + ":";
      }

      function decorate(root) {
        if (!(root instanceof Element)) return;
        const candidates = [];
        const selector = '[data-context-form="relay"], [data-turn-trigger="true"]';
        if (root.matches(selector)) candidates.push(root);
        const owner = typeof root.closest === "function" ? root.closest(selector) : null;
        if (owner && !candidates.includes(owner)) candidates.push(owner);
        for (const el of root.querySelectorAll(selector)) {
          if (!candidates.includes(el)) candidates.push(el);
        }
        for (const box of candidates) {
          const textEl = box.querySelector("[data-context-text]");
          if (!textEl) continue;
          const parsed = stripBridgeHeader(textEl);
          if (!parsed && textEl.dataset.agBridgeParsed !== "true") continue;
          const from = parsed ? parsed.from : textEl.dataset.agBridgeFrom || "External Agent";
          const sender = parsed ? parsed.sender : textEl.dataset.agBridgeSender || "Antigravity Agent";
          const card = box.closest('[data-chat-flow-kind="context"]') || box;
          card.setAttribute("data-ag-bridge-card", "true");
          ensureBadge(box, from, sender);
        }
      }

      const css =
        '[data-ag-bridge-card] [data-context-form="relay"] { width: fit-content; max-width: min(82%, 780px); max-height: none; margin: 0; padding: 14px 16px; overflow: visible; border: 1px solid rgba(99, 102, 241, 0.42); border-left: 4px solid #6366f1; border-radius: 14px 14px 14px 4px; background: var(--dsw-alias-markdown-code-block); color: var(--dsw-alias-label-primary); font: inherit; } ' +
        '.ag-bridge-sender-badge { display: block; width: fit-content; margin: 0 0 8px; color: #6366f1; font-size: 13px; font-weight: 600; line-height: 1.5; } ' +
        '[data-ag-bridge-card] [data-context-text] { margin: 0; overflow: visible; white-space: pre-wrap; overflow-wrap: anywhere; color: inherit; font: inherit; }';

      const styleTag = document.createElement("style");
      styleTag.setAttribute("data-plugin", name);
      styleTag.textContent = css;
      document.head.appendChild(styleTag);

      decorate(document.body);
      const observer = new MutationObserver(function (records) {
        for (const rec of records) {
          for (const node of rec.addedNodes) decorate(node);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });

      ctx.effect(() => () => {
        observer.disconnect();
        styleTag.remove();
      });
    }

    exports.name = name;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  }
});
