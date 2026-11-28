(() => {
  const BTNS_ID = "ytsum-btns";
  const PANEL_ID = "ytsum-panel";
  const POLL_MS = 2000;
  const MAX_WAIT_MS = 45 * 60 * 1000;
  const MAX_QUESTION = 2000;

  const send = async (msg) => {
    const r = await chrome.runtime.sendMessage(msg);
    if (!r?.ok) throw new Error(r?.error || "Réponse vide");
    return r.data;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let panel = null;   // null = pas de panneau, ou fermé par l'utilisateur
  let history = [];   // échanges {q, a} de la conversation en cours (renvoyés au proxy pour le contexte)
  let busy = false;

  // --- Rendu du texte ---------------------------------------------------------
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

  // --- Panneau ----------------------------------------------------------------
  // Il s'insère juste après la rangée titre/boutons, donc avant la description.
  function mountPanel() {
    if (!panel || panel.isConnected) return;
    const row = document.querySelector("ytd-watch-metadata #top-row");
    if (row) row.insertAdjacentElement("afterend", panel);
    else document.body.appendChild(panel); // repli: bulle flottante (classe ytsum-floating)
    panel.classList.toggle("ytsum-floating", !row);
  }

  function closePanel() {
    panel?.remove();
    panel = null;
    history = []; // la conversation repart de zéro
  }

  function setBusy(value) {
    busy = value;
    for (const el of [...document.querySelectorAll(`#${BTNS_ID} button`), ...(panel?.querySelectorAll(".ytsum-ask input, .ytsum-ask button") ?? [])]) {
      el.disabled = value;
    }
  }

  function openPanel() {
    if (panel) return mountPanel();
    panel = document.createElement("div");
    panel.id = PANEL_ID;

    const close = document.createElement("button");
    close.className = "ytsum-close";
    close.textContent = "×";
    close.onclick = closePanel;

    const body = document.createElement("div");
    body.className = "ytsum-body";
    const chat = document.createElement("div");
    chat.className = "ytsum-chat";

    const form = document.createElement("form");
    form.className = "ytsum-ask";
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = MAX_QUESTION;
    input.placeholder = "Pose une question sur la vidéo…";
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = "Envoyer";
    form.append(input, submit);
    form.onsubmit = (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (!q || busy) return;
      input.value = "";
      ask(q);
    };
    // YouTube capte des touches au clavier (espace, "k", "f"…): on empêche qu'elles atteignent le lecteur.
    input.addEventListener("keydown", (e) => e.stopPropagation());
    input.addEventListener("keyup", (e) => e.stopPropagation());
    input.addEventListener("keypress", (e) => e.stopPropagation());

    panel.append(close, body, chat, form);
    mountPanel();
    setBusy(busy);
  }

  function setBody(text, isError = false) {
    const body = panel?.querySelector(".ytsum-body");
    if (!body) return;
    if (isError) body.textContent = text;
    else renderText(body, text);
    body.classList.toggle("ytsum-error", isError);
  }

  // --- Tâches (résumé / question) ---------------------------------------------
  const videoInfo = () => ({
    url: location.href,
    title: document.title.replace(/ - YouTube$/, ""),
    channel: document.querySelector("ytd-channel-name a")?.textContent?.trim() || "",
  });

  // Lance un job sur le proxy et l'interroge jusqu'au résultat. Renvoie null si le panneau est fermé.
  async function runJob(startMsg, onProgress) {
    const job = await send(startMsg);
    const deadline = Date.now() + MAX_WAIT_MS;
    while (Date.now() < deadline) {
      const s = await send({ type: "poll", job });
      if (s.status === "done") return s.summary;
      if (s.status === "error") throw new Error(s.error);
      if (!panel) return null;
      onProgress(s.message || "En cours…");
      await sleep(POLL_MS);
    }
    throw new Error("Délai dépassé.");
  }

  async function summarize() {
    if (busy) return;
    openPanel();
    setBusy(true);
    setBody("Démarrage…");
    try {
      const text = await runJob({ type: "start", payload: videoInfo() }, (m) => setBody(m));
      if (text !== null) setBody(text);
    } catch (e) {
      setBody(String(e.message || e), true);
    } finally {
      setBusy(false);
    }
  }

  async function ask(question) {
    if (busy) return;
    openPanel();
    setBusy(true);

    const entry = document.createElement("div");
    entry.className = "ytsum-entry";
    const q = document.createElement("div");
    q.className = "ytsum-q";
    q.textContent = question; // textContent: la question vient de l'utilisateur, jamais interprétée comme HTML
    const a = document.createElement("div");
    a.className = "ytsum-a";
    a.textContent = "Envoi…";
    entry.append(q, a);
    panel.querySelector(".ytsum-chat").append(entry);
    entry.scrollIntoView({ block: "nearest" });

    try {
      const answer = await runJob(
        { type: "ask", payload: { ...videoInfo(), question, history: history.slice(-10) } },
        (m) => { a.textContent = m; }
      );
      if (answer !== null) {
        renderText(a, answer);
        history.push({ q: question, a: answer });
      }
    } catch (e) {
      a.textContent = String(e.message || e);
      a.classList.add("ytsum-error");
    } finally {
      setBusy(false);
      entry.scrollIntoView({ block: "nearest" });
    }
  }

  // --- Boutons sous la vidéo --------------------------------------------------
  // Ils se placent dans la rangée sous la vidéo, entre la chaîne (cloche) et les J'aime.
  function makePill(label, onClick) {
    const b = document.createElement("button");
    b.className = "ytsum-pill";
    b.textContent = label;
    b.onclick = onClick;
    return b;
  }

  function ensureButtons() {
    const existing = document.getElementById(BTNS_ID);
    if (location.pathname !== "/watch") return existing?.remove();
    if (existing?.isConnected) return;
    const row = document.querySelector("ytd-watch-metadata #top-row");
    const actions = row?.querySelector(":scope > #actions");
    if (!row || !actions) return; // YouTube n'a pas fini d'afficher la page: l'observateur réessaiera
    const wrap = document.createElement("div");
    wrap.id = BTNS_ID;
    wrap.append(
      makePill("Résumer", summarize),
      makePill("Poser une question", () => { openPanel(); panel.querySelector(".ytsum-ask input")?.focus(); })
    );
    row.insertBefore(wrap, actions);
    setBusy(busy);
  }

  // YouTube redessine souvent cette zone: on remet les boutons si besoin (au plus une fois par frame).
  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; ensureButtons(); mountPanel(); });
  }).observe(document.body, { childList: true, subtree: true });

  document.addEventListener("yt-navigate-finish", () => {
    closePanel(); // nouvelle vidéo: on repart de zéro
    ensureButtons();
  });
  ensureButtons();
})();
