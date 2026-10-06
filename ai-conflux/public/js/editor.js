// public/js/editor.js
//
// Rich-text message editor for the chat input. The input is a
// contenteditable <div> (#message-input) instead of a single-line
// <input>, so it supports multiple lines and formatting (bold, italic,
// inline code, code blocks, bulleted/numbered lists) via the toolbar,
// the usual Ctrl/Cmd+B / Ctrl/Cmd+I shortcuts, or pasting formatted text.
//
// What is SENT is Markdown: on send the editor's HTML is converted with
// Turndown (+ its GFM plugin for tables/strikethrough), which is what the
// AI models read best and what the chat stores. When a message is
// forwarded, setMarkdown() renders it back into formatted HTML (marked +
// DOMPurify), so it shows formatted in the box instead of as raw symbols.
//
// Keys:
//   Desktop: Enter = send · Shift+Enter = new line · Ctrl/Cmd+Enter = send
//   Touch devices: Enter = new line (use the Send button)
//   Inside a code block: Enter = new line
//   Inside a list: Enter = new item (Enter on an empty item leaves the list),
//                  Ctrl/Cmd+Enter = send
//
// Depends on globals loaded in index.html: marked, DOMPurify,
// TurndownService, turndownPluginGfm.
//
// Usage: const editor = createEditor({ el, toolbar, onSubmit });
//        editor.getMarkdown(), editor.setMarkdown(md), editor.clear(),
//        editor.setDisabled(bool, placeholder), editor.focus(), editor.isEmpty()

// Only harmless formatting tags survive a paste or a forward.
const SANITIZE_OPTIONS = {
  ALLOWED_TAGS: ["b", "strong", "i", "em", "s", "del", "code", "pre", "p", "br", "div",
    "ul", "ol", "li", "a", "blockquote", "h1", "h2", "h3", "h4", "hr",
    "table", "thead", "tbody", "tr", "th", "td"],
  ALLOWED_ATTR: ["href"],
};

const ZERO_WIDTH = "\u200b"; // placeholder char so an empty <code> can hold the caret

let turndown = null;
function getTurndown() {
  if (turndown) return turndown;
  turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
    strongDelimiter: "**",
    br: "", // <br> -> a single "\n" (matches what the user typed)
  });
  if (window.turndownPluginGfm) turndown.use(window.turndownPluginGfm.gfm);
  // Send exactly what the user typed: no backslash-escaping of *, _, #...
  // (otherwise a prompt like "my_var" would reach the model as "my\_var").
  turndown.escape = (text) => text;
  // Some browsers wrap each typed line in a <div>: one line, not a paragraph.
  turndown.addRule("editorLine", { filter: "div", replacement: (content) => "\n" + content + "\n" });
  // "- item" instead of Turndown's default "-   item".
  turndown.addRule("tightListItem", {
    filter: "li",
    replacement(content, node, options) {
      content = content.replace(/^\n+/, "").replace(/\n+$/, "\n").replace(/\n/gm, "\n   ");
      let prefix = options.bulletListMarker + " ";
      const parent = node.parentNode;
      if (parent.nodeName === "OL") {
        const start = parent.getAttribute("start");
        const index = Array.prototype.indexOf.call(parent.children, node);
        prefix = (start ? Number(start) + index : index + 1) + ". ";
      }
      return prefix + content + (node.nextSibling && !/\n$/.test(content) ? "\n" : "");
    },
  });
  return turndown;
}

function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function createEditor({ el, toolbar, onSubmit }) {
  const isTouch = () => window.matchMedia("(pointer: coarse)").matches;

  function closestInEditor(tagName) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return null;
    let node = sel.anchorNode;
    while (node && node !== el) {
      if (node.nodeName === tagName) return node;
      node = node.parentNode;
    }
    return null;
  }

  function updateEmptyState() {
    const empty = el.textContent.replace(new RegExp(ZERO_WIDTH, "g"), "").trim() === "" &&
      !el.querySelector("li, pre, hr, table");
    el.dataset.empty = empty ? "true" : "false";
  }

  function insertHtml(html) {
    document.execCommand("insertHTML", false, html);
  }

  // A plain line break (<br>) at the caret. Uses the native command where
  // supported, else inserts the <br> by hand (plus a trailing filler <br>
  // when at the very end, or the caret can't move onto the new line).
  function insertLineBreak() {
    if (document.execCommand("insertLineBreak")) return;
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const br = document.createElement("br");
    range.insertNode(br);
    if (!br.nextSibling) br.after(document.createElement("br"));
    range.setStartAfter(br);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function placeCaretAtEnd() {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  const commands = {
    bold: () => document.execCommand("bold"),
    italic: () => document.execCommand("italic"),
    ul: () => document.execCommand("insertUnorderedList"),
    ol: () => document.execCommand("insertOrderedList"),
    code: () => {
      const text = window.getSelection().toString();
      insertHtml(`<code>${escapeHtml(text) || ZERO_WIDTH}</code>${ZERO_WIDTH}`);
    },
    codeblock: () => {
      const text = window.getSelection().toString();
      insertHtml(`<pre><code>${escapeHtml(text) || ZERO_WIDTH}</code></pre><br>`);
    },
  };

  function refreshToolbarState() {
    if (!toolbar) return;
    const map = { bold: "bold", italic: "italic", ul: "insertUnorderedList", ol: "insertOrderedList" };
    toolbar.querySelectorAll("[data-cmd]").forEach((btn) => {
      const native = map[btn.dataset.cmd];
      let active = false;
      if (native && el.contains(window.getSelection().anchorNode)) {
        try { active = document.queryCommandState(native); } catch { active = false; }
      }
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  el.addEventListener("keydown", (e) => {
    if (e.isComposing || e.key !== "Enter") return;
    const inPre = closestInEditor("PRE");
    const inLi = closestInEditor("LI");
    const send = e.ctrlKey || e.metaKey || (!e.shiftKey && !isTouch() && !inPre && !inLi);
    if (send) {
      e.preventDefault();
      onSubmit();
      return;
    }
    if (inLi && !inPre) return; // native: new list item / leave list on empty item
    e.preventDefault();
    if (inPre) document.execCommand("insertText", false, "\n");
    else insertLineBreak();
  });

  // Pasting: formatted HTML is sanitized down to basic formatting; plain
  // text keeps its line breaks.
  el.addEventListener("paste", (e) => {
    e.preventDefault();
    const html = e.clipboardData.getData("text/html");
    const text = e.clipboardData.getData("text/plain");
    if (html) {
      insertHtml(DOMPurify.sanitize(html, SANITIZE_OPTIONS));
    } else if (text) {
      insertHtml(escapeHtml(text).replace(/\r?\n/g, "<br>"));
    }
    updateEmptyState();
  });

  el.addEventListener("input", updateEmptyState);
  document.addEventListener("selectionchange", refreshToolbarState);

  if (toolbar) {
    toolbar.querySelectorAll("[data-cmd]").forEach((btn) => {
      // mousedown + preventDefault keeps the text selection in the editor
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("click", () => {
        if (el.getAttribute("contenteditable") !== "true") return;
        el.focus();
        commands[btn.dataset.cmd]?.();
        updateEmptyState();
        refreshToolbarState();
      });
    });
  }

  updateEmptyState();

  return {
    getMarkdown() {
      return getTurndown()
        .turndown(el.innerHTML)
        .replace(new RegExp(ZERO_WIDTH, "g"), "")
        .trim();
    },
    setMarkdown(markdown) {
      el.innerHTML = DOMPurify.sanitize(marked.parse(markdown, { breaks: true }), SANITIZE_OPTIONS);
      updateEmptyState();
      el.focus();
      placeCaretAtEnd();
    },
    clear() {
      el.innerHTML = "";
      updateEmptyState();
      refreshToolbarState();
    },
    isEmpty() {
      return el.dataset.empty === "true";
    },
    focus() {
      el.focus();
      placeCaretAtEnd();
    },
    setDisabled(disabled, placeholder) {
      el.setAttribute("contenteditable", disabled ? "false" : "true");
      el.setAttribute("aria-disabled", disabled ? "true" : "false");
      if (placeholder) el.dataset.placeholder = placeholder;
      toolbar?.querySelectorAll("button").forEach((b) => { b.disabled = disabled; });
    },
  };
}