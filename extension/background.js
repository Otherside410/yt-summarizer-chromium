const DEFAULTS = { proxyUrl: "http://127.0.0.1:8787", token: "", lang: "français", style: "bullets" };

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const run =
    msg?.type === "start" ? start("/summarize", msg.payload)
    : msg?.type === "ask" ? start("/ask", msg.payload)
    : msg?.type === "poll" ? poll(msg.job)
    : null;
  if (!run) return;
  run.then((data) => sendResponse({ ok: true, data })).catch((e) => sendResponse({ ok: false, error: String(e.message || e) }));
  return true; // réponse asynchrone
});

async function request(path, init = {}) {
  const cfg = { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
  if (!cfg.token) throw new Error("Token du proxy manquant: ouvre les options de l'extension.");
  let res;
  try {
    res = await fetch(`${cfg.proxyUrl.replace(/\/$/, "")}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", "X-Proxy-Token": cfg.token },
    });
  } catch {
    throw new Error("Proxy injoignable: est-il lancé ? (python proxy.py)");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Proxy HTTP ${res.status}`);
  return { data, cfg };
}

async function start(path, payload) {
  const cfg = await chrome.storage.local.get(["lang", "style"]);
  const { data } = await request(path, {
    method: "POST",
    body: JSON.stringify({ ...payload, lang: cfg.lang || DEFAULTS.lang, style: cfg.style || DEFAULTS.style }),
  });
  return data.job;
}

async function poll(job) {
  return (await request(`/job/${encodeURIComponent(job)}`)).data;
}
