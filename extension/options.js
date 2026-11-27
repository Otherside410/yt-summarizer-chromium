const KEYS = ["proxyUrl", "token", "lang", "style"];
const DEFAULTS = { proxyUrl: "http://127.0.0.1:8787", token: "", lang: "français", style: "bullets" };
const $ = (id) => document.getElementById(id);

chrome.storage.local.get(KEYS).then((s) => {
  const v = { ...DEFAULTS, ...s };
  KEYS.forEach((k) => ($(k).value = v[k]));
});

$("save").onclick = async () => {
  await chrome.storage.local.set(Object.fromEntries(KEYS.map((k) => [k, $(k).value.trim()])));
  $("status").textContent = "Enregistré ✓";
  setTimeout(() => ($("status").textContent = ""), 2000);
};
