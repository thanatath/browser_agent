let running = false;

const notify = (text) => {
  console.log("[agent]", text);
  chrome.runtime.sendMessage({ type: "log", text }).catch(() => {});
};

const ensure = (tabId) =>
  chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] }).catch(() => {});

function buildMessages(task, snap, history, changed) {
  const sys =
    `You are a web automation agent. User task: "${task}".\n` +
    `Each step you get the page's interactive elements (each with an index), any ERRORS, and whether the page CHANGED since your last action.\n` +
    `Form fields carry their label, value, required flag, INVALID="<browser message>", aria-invalid, and hint="<wired error/help text>".\n` +
    `Decide the SINGLE next action. Respond ONLY with JSON, no prose:\n` +
    `{"action":"click"|"type"|"done","index":<n>,"text":"<for type>","reason":"<short>"}\n` +
    `VERIFY your own work every step — a click firing does NOT mean it worked:\n` +
    `- If ERRORS is non-empty, or a field shows INVALID=/aria-invalid/hint=, fix that field first (type a valid value), then retry submit.\n` +
    `- If CHANGED_SINCE_LAST=no after you acted, your action had no effect — do something different, never repeat the same action.\n` +
    `- Only answer "done" when the page state actually confirms the task succeeded.`;
  const user =
    `URL: ${snap.url}\nTITLE: ${snap.title}\n` +
    `CHANGED_SINCE_LAST: ${changed}\n` +
    `ERRORS:\n${snap.errors || "(none)"}\n` +
    `ELEMENTS:\n${snap.elements}`;
  return [{ role: "system", content: sys }, ...history, { role: "user", content: user }];
}

async function callLLM(cfg, messages) {
  const r = await fetch(cfg.endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cfg.apiKey ? { Authorization: "Bearer " + cfg.apiKey } : {}) },
    body: JSON.stringify({ model: cfg.model, messages, temperature: 0 }),
  });
  const j = await r.json();
  return j.choices?.[0]?.message?.content ?? "";
}

function parseAction(text) {
  const m = text.match(/\{[\s\S]*\}/); // tolerate prose around the JSON
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

async function run(tabId, cfg) {
  running = true;
  const history = [];
  let prev = "";
  for (let step = 0; step < cfg.maxSteps && running; step++) {
    await ensure(tabId); // re-inject every step -> survives navigations
    const snap = await chrome.tabs.sendMessage(tabId, { type: "snapshot" }).catch(() => null);
    if (!snap) { notify("no content script, stop"); break; }
    const key = snap.url + "|" + snap.elements + "|" + snap.errors;
    const changed = step === 0 ? "n/a" : key !== prev ? "yes" : "no"; // did last action move the world?
    prev = key;
    const reply = await callLLM(cfg, buildMessages(cfg.prompt, snap, history, changed));
    const action = parseAction(reply);
    notify(`step ${step}: ${reply}`);
    if (!action) { notify("parse failed, stop"); break; }
    history.push({ role: "assistant", content: JSON.stringify(action) });
    if (action.action === "done") { notify("DONE: " + (action.reason || "")); break; }
    const res = await chrome.tabs.sendMessage(tabId, { type: "act", action }).catch((e) => ({ ok: false, error: String(e) }));
    history.push({ role: "user", content: "result: " + JSON.stringify(res) });
    await new Promise((r) => setTimeout(r, cfg.delay || 1200));
  }
  running = false;
  notify("stopped");
}

chrome.runtime.onMessage.addListener((msg, _s, send) => {
  if (msg.type === "start") {
    chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => run(tab.id, msg.cfg));
    send({ ok: true });
  } else if (msg.type === "stop") {
    running = false;
    send({ ok: true });
  }
  return true;
});
