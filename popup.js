const $ = (id) => document.getElementById(id);
const FIELDS = ["prompt", "endpoint", "model", "apiKey"];

const read = () => {
  const cfg = {};
  FIELDS.forEach((f) => (cfg[f] = $(f).value.trim()));
  cfg.maxSteps = 25;
  cfg.delay = 1200;
  return cfg;
};

const log = (t) => { const d = $("log"); d.textContent = (t + "\n" + d.textContent).slice(0, 4000); };
const setRun = (on) => $("head").classList.toggle("run", on);

$("save").onclick = async () => { await chrome.storage.local.set({ cfg: read() }); log("saved"); };
$("start").onclick = async () => {
  const cfg = read();
  await chrome.storage.local.set({ cfg });
  chrome.runtime.sendMessage({ type: "start", cfg });
  setRun(true);
  log("started");
};
$("stop").onclick = () => { chrome.runtime.sendMessage({ type: "stop" }); setRun(false); };
chrome.runtime.onMessage.addListener((m) => {
  if (m.type !== "log") return;
  log(m.text);
  if (m.text === "stopped") setRun(false); // loop ended (done / error / maxSteps)
});

(async () => {
  const cfg = (await chrome.storage.local.get("cfg")).cfg || {};
  FIELDS.forEach((f) => { if (cfg[f] != null) $(f).value = cfg[f]; });
})();
