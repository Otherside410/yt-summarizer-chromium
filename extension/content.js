(() => {
  const BTN_ID = "ytsum-btn";
  const PANEL_ID = "ytsum-panel";
  const POLL_MS = 2000;
  const MAX_WAIT_MS = 45 * 60 * 1000;

  const send = async (msg) => {
    const r = await chrome.runtime.sendMessage(msg);
    if (!r?.ok) throw new Error(r?.error || "Réponse vide");
    return r.data;
  };

  let panel = null; // null = pas de panneau, ou fermé par l'utilisateur

  // Timecodes (mm:ss ou h:mm:ss) -> liens qui font sauter la vidéo à ce moment.
  // Construction par nœuds DOM (jamais innerHTML): le texte vient d'un modèle de langage.
  const TIMECODE = /(?<![\d:])(\d{1,2}:\d{2}(?::\d{2})?)(?![\d:])/g;

  function seek(timecode) {
    const seconds = timecode.split(":").reduce((acc, n) => acc * 60 + Number(n), 0);
    const video = document.querySelector("video.html5-main-video") || document.querySelector("video");
    if (!video) return;
    video.currentTime = seconds;
    video.play();
  }

  function renderText(el, text) {
    el.textContent = "";
    let last = 0;
    for (const m of text.matchAll(TIMECODE)) {
      el.append(document.createTextNode(text.slice(last, m.index)));
      const a = document.createElement("a");
      a.className = "ytsum-ts";
      a.href = "#";
      a.textContent = m[1];
      a.onclick = (e) => { e.preventDefault(); seek(m[1]); };
      el.append(a);
      last = m.index + m[0].length;
    }
    el.append(document.createTextNode(text.slice(last)));
  }

  // Le panneau s'insère juste après la rangée titre/boutons, donc avant la description.
  function mountPanel() {
    if (!panel || panel.isConnected) return;
    const row = document.querySelector("ytd-watch-metadata #top-row");
    if (row) row.insertAdjacentElement("afterend", panel);
    else document.body.appendChild(panel); // repli: bulle flottante (classe ytsum-floating)
    panel.classList.toggle("ytsum-floating", !row);
  }

  function showPanel(text, isError = false) {
    if (!panel) {
      panel = document.createElement("div");
      panel.id = PANEL_ID;
      const close = document.createElement("button");
      close.className = "ytsum-close";
      close.textContent = "×";
      close.onclick = () => { panel.remove(); panel = null; };
      const body = document.createElement("div");
      body.className = "ytsum-body";
      panel.append(close, body);
    }
    mountPanel();
    const body = panel.querySelector(".ytsum-body");
    if (isError) body.textContent = text;
    else renderText(body, text);
    body.classList.toggle("ytsum-error", isError);
  }

  async function onClick(btn) {
    btn.disabled = true;
    showPanel("Démarrage…");
    try {
      const job = await send({
        type: "start",
        payload: {
          url: location.href,
          title: document.title.replace(/ - YouTube$/, ""),
          channel: document.querySelector("ytd-channel-name a")?.textContent?.trim() || "",
        },
      });
      const deadline = Date.now() + MAX_WAIT_MS;
      while (Date.now() < deadline) {
        const s = await send({ type: "poll", job });
        if (s.status === "done") return showPanel(s.summary);
        if (s.status === "error") throw new Error(s.error);
        if (!panel) return; // panneau fermé: on arrête d'interroger
        showPanel(s.message || "En cours…");
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
      throw new Error("Délai dépassé.");
    } catch (e) {
      showPanel(String(e.message || e), true);
    } finally {
      btn.disabled = false;
    }
  }

  // Le bouton se place dans la rangée sous la vidéo, entre la chaîne (cloche) et les J'aime.
  function ensureButton() {
    const existing = document.getElementById(BTN_ID);
    if (location.pathname !== "/watch") return existing?.remove();
    if (existing?.isConnected) return;
    const row = document.querySelector("ytd-watch-metadata #top-row");
    const actions = row?.querySelector(":scope > #actions");
    if (!row || !actions) return; // YouTube n'a pas fini d'afficher la page: l'observateur réessaiera
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.textContent = "Résumer";
    btn.onclick = () => onClick(btn);
    row.insertBefore(btn, actions);
  }

  // YouTube redessine souvent cette zone: on remet le bouton si besoin (au plus une fois par frame).
  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; ensureButton(); mountPanel(); });
  }).observe(document.body, { childList: true, subtree: true });

  document.addEventListener("yt-navigate-finish", () => {
    panel?.remove();
    panel = null; // nouvelle vidéo: on repart de zéro
    ensureButton();
  });
  ensureButton();
})();
