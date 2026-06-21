// Injected on demand each step. Guard so re-injection doesn't double-register.
if (!window.__webAgent) {
  window.__webAgent = true;

  let MAP = []; // index -> element, rebuilt every snapshot. Never persisted across refresh.

  const visible = (el) => {
    if (!el.getClientRects().length) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0;
  };

  const clean = (s) => (s || "").trim().replace(/\s+/g, " ");
  const txt = (el) => clean(el && el.innerText);

  // resolve a "id1 id2" attribute (aria-labelledby/describedby/errormessage) to the referenced text
  const refText = (el, attr) =>
    clean((el.getAttribute(attr) || "").split(/\s+/).filter(Boolean)
      .map((id) => txt(document.getElementById(id))).join(" "));

  // human label of a form field: <label for>, wrapping <label>, aria-labelledby, aria-label, placeholder
  function fieldLabel(el) {
    if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) return txt(l); }
    const w = el.closest("label"); if (w) return clean(w.textContent);
    return refText(el, "aria-labelledby") || el.getAttribute("aria-label") || el.placeholder || el.title || "";
  }

  function name(el) {
    const tag = el.tagName.toLowerCase();
    const base = tag === "input" || tag === "textarea" || tag === "select"
      ? fieldLabel(el)
      : txt(el) || el.getAttribute("aria-label") || el.title || el.value;
    return clean(base).slice(0, 120);
  }

  // value + every validation/warning signal so the LLM sees WHY a submit was blocked
  function fieldInfo(el) {
    const tag = el.tagName.toLowerCase();
    if (tag !== "input" && tag !== "textarea" && tag !== "select") return "";
    let s = ` value="${clean(el.value).slice(0, 40)}"`;
    if (el.required || el.getAttribute("aria-required") === "true") s += " required";
    if (el.validity && !el.validity.valid) s += ` INVALID="${el.validationMessage}"`; // Constraint Validation API
    if (el.getAttribute("aria-invalid") === "true") s += " aria-invalid";
    const hint = refText(el, "aria-errormessage") || refText(el, "aria-describedby"); // where the error/help text is wired
    if (hint) s += ` hint="${hint.slice(0, 120)}"`;
    return s;
  }

  // page-level errors/warnings: a11y roles first, then common error containers as fallback
  function errorTexts() {
    const sel =
      '[role=alert],[aria-live="assertive"],[aria-live="polite"],' +
      '.error,.invalid-feedback,.field-error,.help-block,.text-danger,.form-error,[class*="error"]';
    const out = new Set();
    for (const el of document.querySelectorAll(sel)) {
      if (!visible(el)) continue;
      const t = txt(el);
      if (t && t.length <= 200) out.add(t.slice(0, 160)); // ponytail: class*=error is a heuristic; length cap drops noisy wrappers
    }
    return [...out].slice(0, 15).join("\n");
  }

  function snapshot() {
    MAP = [];
    const sel =
      'a,button,input,select,textarea,[role=button],[role=link],[role=tab],[role=menuitem],[onclick],[contenteditable="true"]';
    const lines = [];
    for (const el of document.querySelectorAll(sel)) {
      if (!visible(el) || MAP.length >= 200) continue; // ponytail: cap 200, raise if pages need more
      const i = MAP.length;
      MAP.push(el);
      const tag = el.tagName.toLowerCase();
      const type = el.getAttribute("type") || el.getAttribute("role") || "";
      lines.push(`[${i}] <${tag}${type ? " " + type : ""}> ${name(el)}${fieldInfo(el)}`);
    }
    return { url: location.href, title: document.title, elements: lines.join("\n"), errors: errorTexts() };
  }

  function act(a) {
    const el = MAP[a.index];
    if (!el) return { ok: false, error: "index not found: " + a.index };
    el.scrollIntoView({ block: "center" });
    if (a.action === "type") {
      el.focus();
      el.value = a.text ?? "";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      el.click();
    }
    return { ok: true };
  }

  chrome.runtime.onMessage.addListener((msg, _s, send) => {
    if (msg.type === "snapshot") send(snapshot());
    else if (msg.type === "act") send(act(msg.action));
    return true;
  });
}
