"use strict";

const API_FALLBACK_BASE = "http://127.0.0.1:5000";
const THEME_STORAGE_KEY = "bsh-theme";

const UNITS = ["su", "yol", "temizlik", "ulasim", "park"];
const LABELS = [...UNITS, "insana_birak"];

const UNIT_META = {
  su: { name: "Su ve Kanalizasyon", quick: "Su", matrixShort: "Su", matrixColShort: "Su" },
  yol: { name: "Yol ve Kaldırım", quick: "Yol", matrixShort: "Yol", matrixColShort: "Yol" },
  temizlik: { name: "Temizlik İşleri", quick: "Temizlik", matrixShort: "Temizlik", matrixColShort: "Tem." },
  ulasim: { name: "Ulaşım", quick: "Ulaşım", matrixShort: "Ulaşım", matrixColShort: "Ulaş." },
  park: { name: "Park ve Bahçeler", quick: "Park", matrixShort: "Park", matrixColShort: "Park" },
  insana_birak: { name: "İnsana Yönlendir", quick: "Belirsiz", matrixShort: "İnsan", matrixColShort: "İnsan" },
};

const TYPES = ["normal", "kisa", "yazim_hatali", "belirsiz"];
const TYPE_META = {
  normal: "Normal",
  kisa: "Kısa",
  yazim_hatali: "Yazım hatalı",
  belirsiz: "Belirsiz",
};

const QUICK_EXAMPLES = [
  { unit: "su", text: "sokağımızda 3 gündür su yok" },
  { unit: "yol", text: "ana caddede derin çukur var araçların lastiği patlıyor" },
  { unit: "temizlik", text: "çöpler toplanmıyo koku var" },
  { unit: "ulasim", text: "otobüs 40 dk gelmedi 1/K hattı" },
  { unit: "park", text: "parktaki salıncak kırık" },
  { unit: "insana_birak", text: "hem yolda çukur var hem de otobüs buradan geçmiyor" },
];

const HUMAN_WARNING =
  "Bu şikâyet birden fazla birimi ilgilendiriyor, yeterince açık değil veya kapsam dışında görünüyor. Hatalı yönlendirmeyi önlemek için lütfen kaydı inceleyip uygun birimi elle seçin.";

const ICONS = {
  emptyMark:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4.5h9l4 4V19.5H5z"/><path d="M14 4.5v4h4"/><path d="M8.5 12h6M8.5 15.5h4"/></svg>',
};

const state = {
  api: { status: "checking", base: null, checkPromise: null },
  activeTab: "siniflandir",
  classify: { seq: 0, loading: false, activeText: null, lastText: null, lastResult: null },
  analysis: { status: "idle", data: null, filter: { gercek: "all", tahmin: "all", tur: "all" } },
  examples: { status: "idle", data: null, filter: { birim: "all", tur: "all" } },
};

/* ---------- Yardımcılar ---------- */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function metaFor(code) {
  return (
    UNIT_META[code] || {
      name: code === undefined || code === null || code === "" ? "Bilinmeyen" : String(code),
      quick: String(code ?? "—"),
      matrixShort: String(code ?? "—"),
      matrixColShort: String(code ?? "—"),
    }
  );
}

function typeLabel(code) {
  return TYPE_META[code] || (code === undefined || code === null || code === "" ? "Bilinmeyen" : String(code));
}

function toInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function clamp01(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

function formatInt(value) {
  return toInt(value).toLocaleString("tr-TR");
}

function formatScore(value) {
  return clamp01(value).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function revealIfNeeded(node) {
  if (!node) return;
  const rect = node.getBoundingClientRect();
  const header = $(".topbar");
  const headerBottom = header ? header.getBoundingClientRect().bottom : 0;
  const offscreen = rect.top < headerBottom + 6 || rect.bottom > window.innerHeight - 8;
  if (!offscreen) return;
  requestAnimationFrame(() => {
    node.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  });
}

/* ---------- Tema ---------- */

function applyTheme(theme) {
  const next = theme === "dark" ? "dark" : "light";
  const isDark = next === "dark";
  document.documentElement.dataset.theme = next;
  const button = $("#themeToggle");
  if (button) {
    const label = isDark ? "Açık temaya geç" : "Karanlık temaya geç";
    button.setAttribute("aria-label", label);
    button.title = label;
  }
  const text = $("#themeToggleText");
  if (text) text.textContent = isDark ? "Açık" : "Karanlık";
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.content = isDark ? "#0f1412" : "#e9e2d4";
}

function initTheme() {
  const saved = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  applyTheme(saved);
  const button = $("#themeToggle");
  if (!button) return;
  button.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch (_) {
      // Tarayıcı depolamayı engelliyorsa tema yalnızca bu oturumda kalır.
    }
  });
}

/* ---------- API istemcisi ---------- */

class ApiError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = "ApiError";
    this.offline = Boolean(options.offline);
    this.status = options.status || 0;
  }
}

function apiCandidates() {
  const list = [];
  if (window.location.protocol === "http:" || window.location.protocol === "https:") list.push("");
  const isLocal =
    window.location.protocol === "file:" ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1";
  if (isLocal) list.push(API_FALLBACK_BASE);
  return list;
}

async function fetchJson(url, options = {}, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, cache: "no-store", signal: controller.signal });
    const raw = await response.text();
    let data = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch (_) {
        throw new ApiError(`API yanıtı okunamadı (HTTP ${response.status}).`, { status: response.status });
      }
    }
    return { response, data };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error && error.name === "AbortError") {
      throw new ApiError("API isteği zaman aşımına uğradı.", { offline: true });
    }
    throw new ApiError("API'ye ulaşılamıyor.", { offline: true });
  } finally {
    clearTimeout(timer);
  }
}

async function probeBase(base) {
  try {
    const { response, data } = await fetchJson(`${base}/api/saglik`, { method: "GET" }, 1800);
    return response.ok && data && data.durum === "ok";
  } catch (_) {
    return false;
  }
}

function setApiStatus(status) {
  const chip = $("#apiStatus");
  const long = $("#apiStatusLong");
  const short = $("#apiStatusShort");
  const banner = $("#offlineBanner");
  if (!chip) return;
  const texts = {
    checking: { long: "Kontrol ediliyor", short: "Kontrol" },
    online: { long: "Model bağlı", short: "Model bağlı" },
    offline: { long: "API'ye ulaşılamıyor", short: "API yok" },
  };
  const active = texts[status] ? status : "checking";
  chip.classList.toggle("is-online", active === "online");
  chip.classList.toggle("is-offline", active === "offline");
  chip.classList.toggle("is-checking", active === "checking");
  chip.setAttribute(
    "aria-label",
    active === "online"
      ? "Model API bağlı. Bağlantıyı yeniden kontrol etmek için basın."
      : active === "offline"
        ? "API'ye ulaşılamıyor. Yeniden denemek için basın."
        : "API bağlantısı kontrol ediliyor."
  );
  if (long) long.textContent = texts[active].long;
  if (short) short.textContent = texts[active].short;
  if (banner) banner.hidden = active !== "offline";
}

function checkApi() {
  if (state.api.checkPromise) return state.api.checkPromise;
  state.api.status = "checking";
  setApiStatus("checking");
  const promise = (async () => {
    let found = null;
    for (const base of apiCandidates()) {
      if (await probeBase(base)) {
        found = base;
        break;
      }
    }
    if (found !== null) {
      state.api.base = found;
      state.api.status = "online";
      setApiStatus("online");
      return true;
    }
    state.api.base = null;
    state.api.status = "offline";
    setApiStatus("offline");
    return false;
  })().finally(() => {
    state.api.checkPromise = null;
  });
  state.api.checkPromise = promise;
  return promise;
}

async function reconnectApi() {
  const chip = $("#apiStatus");
  if (chip) chip.disabled = true;
  try {
    if (state.api.checkPromise) return await state.api.checkPromise;
    return await checkApi();
  } finally {
    if (chip) chip.disabled = false;
  }
}

async function ensureApi() {
  if (state.api.status === "online" && state.api.base !== null) return state.api.base;
  if (state.api.checkPromise) {
    const ok = await state.api.checkPromise;
    if (ok && state.api.base !== null) return state.api.base;
  }
  throw new ApiError("API'ye ulaşılamıyor. Model sunucusunun çalıştığını kontrol edin.", { offline: true });
}

function markApiOffline() {
  state.api.status = "offline";
  state.api.base = null;
  setApiStatus("offline");
}

async function apiRequest(path, options = {}, timeoutMs = 9000) {
  const base = await ensureApi();
  let result;
  try {
    result = await fetchJson(`${base}${path}`, options, timeoutMs);
  } catch (error) {
    if (error instanceof ApiError && error.offline) markApiOffline();
    throw error;
  }
  const { response, data } = result;
  if (!response.ok) {
    const message =
      data && typeof data.hata === "string" && data.hata.trim()
        ? data.hata
        : `İstek tamamlanamadı (HTTP ${response.status}).`;
    throw new ApiError(message, { status: response.status });
  }
  return data;
}

async function apiClassify(metin) {
  const data = await apiRequest("/api/siniflandir", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ metin }),
  });
  if (!data || typeof data !== "object" || typeof data.tahmin !== "string") {
    throw new ApiError("API'den beklenen sınıflandırma yanıtı alınamadı.");
  }
  return data;
}

async function apiAnalysis() {
  const data = await apiRequest("/api/analiz");
  if (!data || typeof data !== "object" || !data.birim_ozeti || typeof data.birim_ozeti !== "object") {
    throw new ApiError("API'den beklenen analiz verisi alınamadı.");
  }
  return data;
}

async function apiExamples() {
  const data = await apiRequest("/api/ornekler");
  if (!Array.isArray(data)) {
    throw new ApiError("API'den beklenen örnek listesi alınamadı.");
  }
  return data
    .filter((item) => item && typeof item === "object")
    .map((item) => ({
      id: item.id,
      metin: typeof item.metin === "string" ? item.metin : "",
      birim: typeof item.birim === "string" ? item.birim : "",
      tur: typeof item.tur === "string" ? item.tur : "",
    }));
}

async function handleOfflineRetry() {
  await reconnectApi();
  if (state.api.status !== "online") return;
  if (state.activeTab === "analiz") loadAnalysis();
  else if (state.activeTab === "ornekler") loadExamples();
}

/* ---------- Sekmeler ---------- */

const TAB_NAMES = ["siniflandir", "analiz", "ornekler"];

function tabFromHash() {
  const raw = window.location.hash.replace(/^#/, "").toLowerCase();
  return TAB_NAMES.includes(raw) ? raw : "siniflandir";
}

function setActiveTab(name, options = {}) {
  const tabName = TAB_NAMES.includes(name) ? name : "siniflandir";
  state.activeTab = tabName;
  $$(".file-tab").forEach((tab) => {
    const selected = tab.dataset.tab === tabName;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    tab.classList.toggle("is-active", selected);
    if (selected && options.focusTab) tab.focus();
  });
  $$(".tab-panel").forEach((panel) => {
    panel.hidden = panel.id !== `panel-${tabName}`;
  });
  if (options.updateHash !== false) {
    const hash = `#${tabName}`;
    if (window.location.hash !== hash) {
      try {
        window.history.replaceState(null, "", hash);
      } catch (_) {
        window.location.hash = hash;
      }
    }
  }
  if (tabName === "analiz" && state.analysis.status === "idle") loadAnalysis();
  if (tabName === "ornekler" && state.examples.status === "idle") loadExamples();
}

function initTabs() {
  const tablist = $(".file-tabs");
  if (!tablist) return;
  const tabs = $$(".file-tab", tablist);
  tabs.forEach((tab) => {
    tab.addEventListener("click", () => setActiveTab(tab.dataset.tab));
  });
  tablist.addEventListener("keydown", (event) => {
    const current = tabs.indexOf(document.activeElement);
    if (current < 0) return;
    let next = null;
    if (event.key === "ArrowRight") next = (current + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (current - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault();
    setActiveTab(tabs[next].dataset.tab, { focusTab: true });
  });
  window.addEventListener("hashchange", () => {
    const name = tabFromHash();
    if (name !== state.activeTab) setActiveTab(name, { updateHash: false });
  });
}

/* ---------- Sınıflandır sekmesi ---------- */

function renderQuickExamples() {
  const wrap = $("#quickExamples");
  if (!wrap) return;
  wrap.replaceChildren();
  QUICK_EXAMPLES.forEach((example) => {
    const meta = metaFor(example.unit);
    const button = el("button", "quick-card");
    button.type = "button";
    button.dataset.unit = example.unit;
    button.dataset.quickText = example.text;
    button.setAttribute("aria-label", `${meta.quick} örneğini sınıflandır: ${example.text}`);
    button.append(el("span", "quick-unit", meta.quick), el("span", "quick-text", example.text));
    button.addEventListener("click", () => classifyFromExternal(example.text));
    wrap.append(button);
  });
}

function syncQuickActive() {
  $$(".quick-card").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.quickText === state.classify.activeText);
  });
}

function updateCharCount() {
  const input = $("#complaintInput");
  const counter = $("#charCount");
  if (!input || !counter) return;
  counter.textContent = `${formatInt(input.value.length)} karakter`;
}

function hideInputError() {
  const error = $("#inputError");
  const input = $("#complaintInput");
  if (error) {
    error.hidden = true;
    error.textContent = "";
  }
  if (input) input.removeAttribute("aria-invalid");
}

function showInputError(message) {
  const error = $("#inputError");
  const input = $("#complaintInput");
  if (error) {
    error.textContent = message;
    error.hidden = false;
  }
  if (input) {
    input.setAttribute("aria-invalid", "true");
    input.focus();
  }
}

function setInputValue(text) {
  const input = $("#complaintInput");
  if (!input) return;
  input.value = text;
  updateCharCount();
  hideInputError();
}

function setClassifyLoading(loading) {
  state.classify.loading = loading;
  const button = $("#classifyBtn");
  const label = $("#classifyBtnText");
  if (!button) return;
  button.disabled = loading;
  button.classList.toggle("is-loading", loading);
  button.setAttribute("aria-busy", String(loading));
  if (label) label.textContent = loading ? "Sınıflandırılıyor..." : "Şikâyeti sınıflandır";
}

function renderResultEmpty() {
  const region = $("#resultRegion");
  if (!region) return;
  const box = el("div", "result-empty");
  const mark = el("span", "empty-mark");
  mark.innerHTML = ICONS.emptyMark;
  box.append(
    mark,
    el("h3", "", "Sonuç burada hazırlanır"),
    el(
      "p",
      "",
      "Bir şikâyet yazın ya da sunum örneklerinden birine dokunun. Birim, güven skoru, gerekçe ve eşleşen kelimeler burada görünür."
    )
  );
  region.replaceChildren(box);
}

function renderResultLoading() {
  const region = $("#resultRegion");
  if (!region) return;
  const box = el("div", "result-loading");
  box.setAttribute("aria-busy", "true");
  const label = el("div", "loading-label");
  label.append(el("span", "loading-spinner"), document.createTextNode("Metin inceleniyor..."));
  box.append(
    label,
    el("span", "skeleton skeleton--sm"),
    el("span", "skeleton skeleton--title"),
    el("span", "skeleton skeleton--bar"),
    el("span", "skeleton skeleton--block")
  );
  region.replaceChildren(box);
}

function errorMessageFor(error) {
  if (error instanceof ApiError && error.offline) {
    return "Model API'sine ulaşılamıyor. Flask sunucusunun çalıştığını kontrol edip yeniden deneyin.";
  }
  if (error && typeof error.message === "string" && error.message.trim()) return error.message;
  return "Beklenmeyen bir hata oluştu. Lütfen yeniden deneyin.";
}

function renderResultError(error) {
  const region = $("#resultRegion");
  if (!region) return;
  const box = el("div", "result-error");
  box.append(
    el("h3", "", "Sonuç alınamadı"),
    el("p", "", errorMessageFor(error))
  );
  const retry = el("button", "secondary-btn secondary-btn--compact", "Tekrar dene");
  retry.type = "button";
  retry.addEventListener("click", retryClassification);
  box.append(retry);
  region.replaceChildren(box);
}

async function retryClassification() {
  const text = (state.classify.lastText || ($("#complaintInput") ? $("#complaintInput").value.trim() : "")).trim();
  if (!text) return;
  if (state.api.status !== "online") {
    const ok = await reconnectApi();
    if (!ok) {
      renderResultError(new ApiError("API'ye ulaşılamıyor.", { offline: true }));
      return;
    }
  }
  runClassification(text);
}

function renderResult(result) {
  const region = $("#resultRegion");
  if (!region) return;
  const prediction = typeof result.tahmin === "string" ? result.tahmin : "insana_birak";
  const meta = metaFor(prediction);
  const isHuman = Boolean(result.insana_birak) || prediction === "insana_birak";
  const score = clamp01(result.guven);

  const slip = el("article", `result-slip${isHuman ? " result-slip--human" : ""}`);
  slip.dataset.unit = prediction;
  slip.setAttribute("aria-label", `Yönlendirme sonucu: ${meta.name}`);

  const top = el("div", "slip-top");
  top.append(el("span", "status-badge", isHuman ? "İnsana yönlendirildi" : "Otomatik yönlendirme"));
  const scoreEl = el("span", "score");
  scoreEl.append(document.createTextNode("Güven skoru "), el("strong", "", formatScore(score)), document.createTextNode(" / 1,00"));
  top.append(scoreEl);

  const unitTitle = el("h3", "slip-unit", meta.name);

  const track = el("div", "score-track");
  track.setAttribute("aria-hidden", "true");
  const fill = el("span", "score-fill");
  fill.style.width = `${Math.round(score * 100)}%`;
  track.append(fill);

  slip.append(top, unitTitle, track);

  if (isHuman) {
    const warning = el("p", "slip-warning");
    warning.append(el("strong", "", "İnsana Yönlendirildi:"), document.createTextNode(` ${HUMAN_WARNING}`));
    slip.append(warning);
  }

  const reason = el("p", "slip-reason");
  reason.append(
    el("span", "micro-label", "Neden bu sonuç?"),
    document.createTextNode(
      typeof result.neden === "string" && result.neden.trim() ? result.neden : "API bu karar için bir açıklama döndürmedi."
    )
  );
  slip.append(reason);

  const wordsSection = el("div", "slip-section");
  const wordsHead = el("div", "slip-section-head");
  wordsHead.append(el("span", "micro-label", "Eşleşen kelimeler"));
  wordsSection.append(wordsHead);
  const words = Array.isArray(result.eslesen_kelimeler) ? result.eslesen_kelimeler.map((word) => String(word)) : [];
  if (words.length > 0) {
    const wordList = el("div", "word-list");
    words.forEach((word) => wordList.append(el("span", "word-chip", word)));
    wordsSection.append(wordList);
  } else {
    wordsSection.append(el("p", "word-empty", "Hiçbir birimle eşleşen kelime bulunamadı."));
  }
  slip.append(wordsSection);

  const candSection = el("div", "slip-section");
  const candHead = el("div", "slip-section-head");
  candHead.append(el("span", "micro-label", "Birim eşleşme sayıları"), el("span", "micro-note", "Eşleşen kelime adedi"));
  candSection.append(candHead);

  const adaylar = result.adaylar && typeof result.adaylar === "object" ? result.adaylar : {};
  const counts = UNITS.map((unit) => toInt(adaylar[unit]));
  const maxCount = Math.max(1, ...counts);
  const candList = el("div", "cand-list");
  UNITS.forEach((unit, index) => {
    const count = counts[index];
    const row = el("div", "cand-row");
    row.dataset.unit = unit;
    row.append(el("span", "cand-name", metaFor(unit).name));
    const barTrack = el("span", "cand-track");
    const barFill = el("span", "cand-fill");
    barFill.style.width = `${(count / maxCount) * 100}%`;
    barTrack.append(barFill);
    row.append(barTrack, el("span", "cand-count", formatInt(count)));
    candList.append(row);
  });
  candSection.append(candList);
  slip.append(candSection);

  slip.append(
    el(
      "p",
      "slip-foot",
      "Güven skoru sezgisel bir değerdir; kalibre edilmiş bir olasılık değildir. Aday sayıları eşleşen kelime adetleridir."
    )
  );

  region.replaceChildren(slip);
}

function announceResult(result) {
  const announcement = $("#resultAnnouncement");
  if (!announcement) return;
  const meta = metaFor(result.tahmin);
  announcement.textContent = `Sonuç: ${meta.name}. Güven skoru ${formatScore(result.guven)} / 1,00.`;
}

async function runClassification(rawText) {
  const text = typeof rawText === "string" ? rawText.trim() : "";
  if (!text) {
    showInputError("Sınıflandırmak için bir şikâyet metni girin.");
    return;
  }
  hideInputError();
  const seq = ++state.classify.seq;
  state.classify.activeText = text;
  state.classify.lastText = text;
  state.classify.lastResult = null;
  syncQuickActive();
  setClassifyLoading(true);
  renderResultLoading();

  try {
    const result = await apiClassify(text);
    if (seq !== state.classify.seq) return;
    state.classify.lastResult = result;
    renderResult(result);
    announceResult(result);
    revealIfNeeded($("#resultCol"));
  } catch (error) {
    if (seq !== state.classify.seq) return;
    renderResultError(error);
    revealIfNeeded($("#resultCol"));
  } finally {
    if (seq === state.classify.seq) setClassifyLoading(false);
  }
}

function classifyFromExternal(text) {
  const clean = typeof text === "string" ? text : "";
  if (!clean.trim()) return;
  setActiveTab("siniflandir");
  setInputValue(clean);
  runClassification(clean);
}

function clearComposer() {
  state.classify.seq += 1;
  state.classify.activeText = null;
  state.classify.lastText = null;
  state.classify.lastResult = null;
  setClassifyLoading(false);
  setInputValue("");
  renderResultEmpty();
  const announcement = $("#resultAnnouncement");
  if (announcement) announcement.textContent = "";
  syncQuickActive();
  const input = $("#complaintInput");
  if (input) input.focus();
}

function initClassify() {
  const form = $("#classifyForm");
  const input = $("#complaintInput");
  const clear = $("#clearBtn");
  if (!form || !input) return;
  updateCharCount();
  input.addEventListener("input", () => {
    updateCharCount();
    hideInputError();
  });
  input.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    runClassification(input.value);
  });
  if (clear) clear.addEventListener("click", clearComposer);
  renderResultEmpty();
}

function initConnectionEvents() {
  const chip = $("#apiStatus");
  const bannerRetry = $("#offlineRetryBtn");
  if (chip) chip.addEventListener("click", handleOfflineRetry);
  if (bannerRetry) bannerRetry.addEventListener("click", handleOfflineRetry);
}

/* ---------- Birim Analizi sekmesi ---------- */

function setButtonBusy(button, busy, busyText) {
  if (!button) return;
  button.disabled = busy;
  const label = button.querySelector("span");
  if (label) label.textContent = busy ? busyText : "Yenile";
}

function summaryOf(source) {
  const s = source && typeof source === "object" ? source : {};
  return {
    toplam: toInt(s.toplam),
    dogru: toInt(s.dogru),
    yanlis: toInt(s.yanlis),
    insana_birakilan: toInt(s.insana_birakilan),
  };
}

function analysisTotal(data) {
  if (data && data.toplam !== undefined && data.toplam !== null) return toInt(data.toplam);
  const ozet = data && data.birim_ozeti && typeof data.birim_ozeti === "object" ? data.birim_ozeti : {};
  return LABELS.reduce((sum, code) => sum + toInt(ozet[code] && ozet[code].toplam), 0);
}

function renderAnalysisLoading() {
  const region = $("#analysisRegion");
  if (!region) return;
  const panel = el("div", "state-panel state-loading");
  panel.setAttribute("aria-busy", "true");
  const label = el("div", "loading-label");
  label.append(el("span", "loading-spinner"), document.createTextNode("Analiz verisi alınıyor..."));
  panel.append(
    label,
    el("span", "skeleton skeleton--sm"),
    el("span", "skeleton skeleton--bar"),
    el("span", "skeleton skeleton--block")
  );
  region.replaceChildren(panel);
}

function renderAnalysisError(error) {
  const region = $("#analysisRegion");
  if (!region) return;
  const panel = el("div", "state-panel state-panel--error");
  panel.append(
    el("h3", "state-title", "Analiz verisi alınamadı"),
    el("p", "state-text", errorMessageFor(error))
  );
  const retry = el("button", "secondary-btn secondary-btn--compact", "Tekrar dene");
  retry.type = "button";
  retry.addEventListener("click", refreshAnalysis);
  const actions = el("div", "state-actions");
  actions.append(retry);
  panel.append(actions);
  region.replaceChildren(panel);
}

async function refreshAnalysis() {
  if (state.analysis.status === "loading") return;
  if (state.api.status !== "online") {
    const ok = await reconnectApi();
    if (!ok) {
      state.analysis.data = null;
      state.analysis.status = "error";
      renderAnalysisError(new ApiError("API'ye ulaşılamıyor.", { offline: true }));
      return;
    }
  }
  await loadAnalysis();
}

async function loadAnalysis() {
  if (state.analysis.status === "loading") return;
  const region = $("#analysisRegion");
  if (!region) return;
  const button = $("#refreshAnalysisBtn");
  const hadData = state.analysis.status === "ready" && state.analysis.data !== null;
  state.analysis.status = "loading";
  setButtonBusy(button, true, "Yenileniyor...");
  if (!hadData) renderAnalysisLoading();
  try {
    const data = await apiAnalysis();
    state.analysis.data = data;
    state.analysis.status = "ready";
    renderAnalysis(data);
  } catch (error) {
    state.analysis.data = null;
    state.analysis.status = "error";
    renderAnalysisError(error);
  } finally {
    setButtonBusy(button, false);
  }
}

function initAnalysisEvents() {
  const button = $("#refreshAnalysisBtn");
  if (button) button.addEventListener("click", refreshAnalysis);
}

function buildLedgerCell(label, value, sub, tone) {
  const cell = el("div", "ledger-cell");
  cell.append(
    el("span", "ledger-label", label),
    el("span", `ledger-value${tone ? ` ${tone}` : ""}`, formatInt(value)),
    el("span", "ledger-sub", sub)
  );
  return cell;
}

function buildSummaryTable(captionText, firstHeader, rows, renderLabel) {
  const table = el("table", "data-table");
  table.append(el("caption", "sr-only", captionText));
  const thead = el("thead");
  const headRow = el("tr");
  [firstHeader, "Örnek", "Doğru", "Yanlış oto.", "İnsana bırakılan"].forEach((text) => {
    const th = el("th", "", text);
    th.scope = "col";
    headRow.append(th);
  });
  thead.append(headRow);
  table.append(thead);

  const tbody = el("tbody");
  rows.forEach((row) => {
    const tr = el("tr");
    const th = el("th");
    th.scope = "row";
    renderLabel(th, row);
    tr.append(th);
    const cells = [
      { value: row.toplam, tone: "num-zero" },
      { value: row.dogru, tone: row.dogru > 0 ? "num-good" : "num-zero" },
      { value: row.yanlis, tone: row.yanlis > 0 ? "num-bad" : "num-zero" },
      { value: row.insana_birakilan, tone: row.insana_birakilan > 0 ? "num-human" : "num-zero" },
    ];
    cells.forEach((cell) => tr.append(el("td", `num ${cell.tone}`, formatInt(cell.value))));
    tbody.append(tr);
  });
  table.append(tbody);
  return table;
}

function renderAnalysis(data) {
  const region = $("#analysisRegion");
  if (!region) return;

  const birimOzeti = data.birim_ozeti && typeof data.birim_ozeti === "object" ? data.birim_ozeti : {};
  const turOzeti = data.tur_ozeti && typeof data.tur_ozeti === "object" ? data.tur_ozeti : {};
  const matrix = data.karisiklik_matrisi && typeof data.karisiklik_matrisi === "object" ? data.karisiklik_matrisi : {};
  const errors = Array.isArray(data.hatalar) ? data.hatalar : [];

  const unitRows = LABELS.map((code) => ({ code, ...summaryOf(birimOzeti[code]) }));
  const total = analysisTotal(data);
  const totalDogru = unitRows.reduce((sum, row) => sum + row.dogru, 0);
  const totalYanlis = unitRows.reduce((sum, row) => sum + row.yanlis, 0);
  const totalInsana = unitRows.reduce((sum, row) => sum + row.insana_birakilan, 0);

  const typeCodes = [...TYPES];
  Object.keys(turOzeti).forEach((code) => {
    if (!typeCodes.includes(code)) typeCodes.push(code);
  });
  const typeRows = typeCodes.map((code) => ({ code, ...summaryOf(turOzeti[code]) }));
  const errorTypeCodes = [...TYPES];
  errors.forEach((item) => {
    const code = item && item.tur !== undefined && item.tur !== null ? String(item.tur) : "";
    if (code && !errorTypeCodes.includes(code)) errorTypeCodes.push(code);
  });

  const fragment = document.createDocumentFragment();

  // Özet sayıları
  const ledger = el("div", "ledger-strip");
  ledger.setAttribute("aria-label", "Analiz özeti");
  ledger.append(
    buildLedgerCell("Örnek", total, "test kaydı", ""),
    buildLedgerCell("Doğru", totalDogru, "beklenen etiketle aynı", "is-good"),
    buildLedgerCell("Yanlış otomatik", totalYanlis, "farklı birime giden", "is-bad"),
    buildLedgerCell("İnsana bırakılan", totalInsana, "doğru bırakılanlar dahil", "is-human")
  );
  fragment.append(ledger);

  const defs = el("dl", "defs-list");
  [
    ["Doğru", "Tahminin beklenen etiketle aynı olduğu kayıtlar."],
    ["Yanlış", "Şikâyetin yanlış birime otomatik yönlendirildiği kayıtlar; insana bırakılanlar bu sayıya girmez."],
    [
      "İnsana bırakılan",
      "Tahmini insana bırakma olan tüm kayıtlar. Beklenen etiketi İnsana Yönlendir olan doğru kararlar hem Doğru hem bu sayıda yer alır.",
    ],
  ].forEach(([term, description]) => {
    const wrap = el("div", "def");
    wrap.append(el("dt", "", term), el("dd", "", description));
    defs.append(wrap);
  });
  fragment.append(defs);

  // Birim ve zorluk türü tabloları
  const spread = el("div", "analysis-spread");

  const unitCol = el("div", "spread-col");
  unitCol.append(el("h3", "section-title", "Birimlere göre"));
  const unitWrap = el("div", "table-scroll");
  unitWrap.append(
    buildSummaryTable(
      "Beklenen birime göre toplam, doğru, yanlış otomatik ve insana bırakılan sayıları",
      "Birim",
      unitRows,
      (th, row) => {
        const meta = metaFor(row.code);
        const span = el("span", "unit-cell");
        span.dataset.unit = row.code;
        span.append(el("span", "unit-dot"), document.createTextNode(meta.name));
        th.append(span);
      }
    )
  );
  unitCol.append(unitWrap);
  spread.append(unitCol);

  const typeCol = el("div", "spread-col");
  typeCol.append(el("h3", "section-title", "Zorluk türüne göre"));
  const typeWrap = el("div", "table-scroll");
  typeWrap.append(
    buildSummaryTable(
      "Zorluk türüne göre toplam, doğru, yanlış otomatik ve insana bırakılan sayıları",
      "Zorluk türü",
      typeRows,
      (th, row) => {
        th.textContent = typeLabel(row.code);
      }
    )
  );
  typeCol.append(typeWrap);
  spread.append(typeCol);
  fragment.append(spread);

  // Karışıklık matrisi
  let hasOffDiagonal = false;
  const matrixBlock = el("section", "matrix-block");
  matrixBlock.setAttribute("aria-labelledby", "matrixTitle");
  const matrixHead = el("div", "matrix-head");
  const matrixTitleWrap = el("div", "section-head");
  const matrixTitle = el("h3", "section-title", "Karışıklık matrisi");
  matrixTitle.id = "matrixTitle";
  const matrixHint = el("span", "section-hint", "Satırlar beklenen birimi, sütunlar tahmini gösterir.");
  matrixTitleWrap.append(matrixTitle, matrixHint);
  const legend = el("div", "matrix-legend");
  [
    ["is-diag", "Doğru"],
    ["is-human", "İnsana bırakma"],
    ["is-err", "Yanlış otomatik"],
  ].forEach(([swatchClass, label]) => {
    const item = el("span", "legend-item");
    const swatch = el("span", `legend-swatch ${swatchClass}`);
    swatch.setAttribute("aria-hidden", "true");
    item.append(swatch, document.createTextNode(label));
    legend.append(item);
  });
  matrixHead.append(matrixTitleWrap, legend);
  matrixBlock.append(matrixHead);

  const matrixHintLine = el("p", "section-hint");
  matrixHintLine.style.margin = "0 0 9px";

  const matrixTable = el("table", "matrix-table");
  matrixTable.append(
    el("caption", "sr-only", "Karışıklık matrisi. Satırlar beklenen birimi, sütunlar tahmini gösterir.")
  );
  const matrixThead = el("thead");
  const matrixHeadRow = el("tr");
  const corner = el("th", "mx-corner");
  corner.scope = "col";
  const cornerLg = el("span", "lg-only", "Beklenen / Tahmin");
  const cornerSm = el("span", "sm-only");
  cornerSm.append(document.createTextNode("Beklenen"), el("br"), document.createTextNode("/ Tahmin"));
  corner.append(cornerLg, cornerSm);
  matrixHeadRow.append(corner);
  LABELS.forEach((code) => {
    const meta = metaFor(code);
    const th = el("th");
    th.scope = "col";
    th.append(el("span", "lg-only", meta.name), el("span", "sm-only", meta.matrixColShort || meta.matrixShort));
    matrixHeadRow.append(th);
  });
  matrixThead.append(matrixHeadRow);
  matrixTable.append(matrixThead);

  const matrixBody = el("tbody");
  LABELS.forEach((rowCode) => {
    const tr = el("tr");
    const rowMeta = metaFor(rowCode);
    const rowHead = el("th");
    rowHead.scope = "row";
    rowHead.append(el("span", "lg-only", rowMeta.name), el("span", "sm-only", rowMeta.matrixShort));
    tr.append(rowHead);

    LABELS.forEach((colCode) => {
      const value = toInt(matrix[rowCode] && matrix[rowCode][colCode]);
      const td = el("td");
      if (value === 0) {
        td.className = "mx-cell mx-zero";
        td.textContent = "0";
      } else if (rowCode === colCode) {
        td.className = "mx-cell mx-diag";
        td.textContent = formatInt(value);
      } else {
        hasOffDiagonal = true;
        const targetMeta = metaFor(colCode);
        const tone = colCode === "insana_birak" ? "mx-human" : "mx-err";
        td.className = `mx-cell ${tone} mx-clickable`;
        const button = el("button", "mx-btn", formatInt(value));
        button.type = "button";
        button.dataset.gercek = rowCode;
        button.dataset.tahmin = colCode;
        const active =
          state.analysis.filter.gercek === rowCode && state.analysis.filter.tahmin === colCode;
        button.setAttribute("aria-pressed", String(active));
        button.setAttribute(
          "aria-label",
          `${rowMeta.name} beklenirken ${targetMeta.name} tahmin edildi: ${formatInt(value)} hata.${
            active ? " Filtreyi kaldır." : " Hataları listele."
          }`
        );
        button.addEventListener("click", () => toggleMatrixFilter(rowCode, colCode));
        td.append(button);
      }
      tr.append(td);
    });
    matrixBody.append(tr);
  });
  matrixTable.append(matrixBody);

  matrixHintLine.textContent = hasOffDiagonal
    ? "Diyagonal dışındaki bir sayıya dokunun; ilgili hatalar aşağıda listelenir."
    : "Bu veri setinde diyagonal dışındaki tüm hücreler sıfır.";
  const matrixWrap = el("div", "matrix-wrap");
  matrixWrap.append(matrixHintLine, matrixTable);
  matrixBlock.append(matrixWrap);
  fragment.append(matrixBlock);

  // Hatalar ve filtreler
  const errorsBlock = el("section", "errors-block");
  errorsBlock.id = "errorsBlock";
  errorsBlock.setAttribute("aria-labelledby", "errorsTitle");
  const errorsHead = el("div", "errors-head");
  const errorsTitleWrap = el("div", "errors-title-wrap");
  const errorsTitle = el("h3", "section-title", "Hatalar");
  errorsTitle.id = "errorsTitle";
  const countLine = el("div", "errors-count-line");
  const errorCount = el("span");
  errorCount.id = "errorCountText";
  const clearFilters = el("button", "filter-clear", "Filtreleri temizle");
  clearFilters.type = "button";
  clearFilters.id = "clearErrorFilters";
  clearFilters.hidden = true;
  clearFilters.addEventListener("click", resetErrorFilters);
  countLine.append(errorCount, clearFilters);
  errorsTitleWrap.append(errorsTitle, countLine);

  const filtersWrap = el("div", "error-filters");
  filtersWrap.setAttribute("role", "group");
  filtersWrap.setAttribute("aria-label", "Hata filtreleri");
  filtersWrap.append(
    buildFilterField("Gerçek birim", "errorFilterGercek", "filter-field--unit", [
      { value: "all", label: "Tüm birimler" },
      ...LABELS.map((code) => ({ value: code, label: metaFor(code).name })),
    ], state.analysis.filter.gercek, (value) => {
      state.analysis.filter.gercek = value;
      onAnalysisFilterChange();
    }),
    buildFilterField("Tahmin", "errorFilterTahmin", "filter-field--unit", [
      { value: "all", label: "Tüm birimler" },
      ...LABELS.map((code) => ({ value: code, label: metaFor(code).name })),
    ], state.analysis.filter.tahmin, (value) => {
      state.analysis.filter.tahmin = value;
      onAnalysisFilterChange();
    }),
    buildFilterField("Zorluk türü", "errorFilterTur", "filter-field--type", [
      { value: "all", label: "Tüm türler" },
      ...errorTypeCodes.map((code) => ({ value: code, label: typeLabel(code) })),
    ], state.analysis.filter.tur, (value) => {
      state.analysis.filter.tur = value;
      onAnalysisFilterChange();
    })
  );
  errorsHead.append(errorsTitleWrap, filtersWrap);
  errorsBlock.append(errorsHead);
  const errorList = el("div", "error-list");
  errorList.id = "errorList";
  errorsBlock.append(errorList);
  fragment.append(errorsBlock);

  const source = el("p", "analysis-source");
  source.append(
    document.createTextNode("Kaynak: "),
    el("code", "", "/api/analiz"),
    document.createTextNode(" uç noktası. Sayılar API'nin döndürdüğü analiz çıktısından gelir.")
  );
  fragment.append(source);

  region.replaceChildren(fragment);
  syncAnalysisSelects();
  renderErrorList();
}

function buildFilterField(labelText, selectId, extraClass, options, selectedValue, onChange) {
  const field = el("div", `filter-field ${extraClass || ""}`.trim());
  const label = el("label", "filter-label", labelText);
  label.htmlFor = selectId;
  const wrap = el("div", "select-wrap");
  const select = el("select");
  select.id = selectId;
  options.forEach((option) => {
    const node = el("option", "", option.label);
    node.value = option.value;
    select.append(node);
  });
  select.value = selectedValue;
  select.addEventListener("change", () => onChange(select.value));
  wrap.append(select);
  field.append(label, wrap);
  return field;
}

function syncAnalysisSelects() {
  const map = [
    ["errorFilterGercek", "gercek"],
    ["errorFilterTahmin", "tahmin"],
    ["errorFilterTur", "tur"],
  ];
  map.forEach(([selectId, key]) => {
    const select = document.getElementById(selectId);
    if (!select) return;
    const wanted = state.analysis.filter[key];
    const exists = Array.from(select.options).some((option) => option.value === wanted);
    if (!exists) state.analysis.filter[key] = "all";
    select.value = state.analysis.filter[key];
  });
}

function onAnalysisFilterChange() {
  syncAnalysisSelects();
  updateMatrixPressed();
  renderErrorList();
}

function resetErrorFilters() {
  state.analysis.filter = { gercek: "all", tahmin: "all", tur: "all" };
  syncAnalysisSelects();
  updateMatrixPressed();
  renderErrorList();
}

function toggleMatrixFilter(gercek, tahmin) {
  const filter = state.analysis.filter;
  const same = filter.gercek === gercek && filter.tahmin === tahmin;
  filter.gercek = same ? "all" : gercek;
  filter.tahmin = same ? "all" : tahmin;
  onAnalysisFilterChange();
  if (!same) {
    const target = $("#errorsBlock");
    if (target) {
      requestAnimationFrame(() => {
        target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
      });
    }
  }
}

function updateMatrixPressed() {
  const filter = state.analysis.filter;
  $$(".mx-btn").forEach((button) => {
    const row = button.dataset.gercek;
    const col = button.dataset.tahmin;
    const active = filter.gercek === row && filter.tahmin === col;
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute(
      "aria-label",
      `${metaFor(row).name} beklenirken ${metaFor(col).name} tahmin edildi: ${button.textContent} hata.${
        active ? " Filtreyi kaldır." : " Hataları listele."
      }`
    );
  });
}

function errorFiltersActive() {
  const filter = state.analysis.filter;
  return filter.gercek !== "all" || filter.tahmin !== "all" || filter.tur !== "all";
}

function renderErrorList() {
  const data = state.analysis.data;
  const list = $("#errorList");
  if (!data || !list) return;
  const errors = Array.isArray(data.hatalar) ? data.hatalar : [];
  const filter = state.analysis.filter;
  const filtered = errors.filter((item) => {
    if (!item || typeof item !== "object") return false;
    if (filter.gercek !== "all" && item.gercek !== filter.gercek) return false;
    if (filter.tahmin !== "all" && item.tahmin !== filter.tahmin) return false;
    if (filter.tur !== "all" && item.tur !== filter.tur) return false;
    return true;
  });

  const count = $("#errorCountText");
  const clearButton = $("#clearErrorFilters");
  const active = errorFiltersActive();
  if (count) {
    count.textContent = active
      ? `${formatInt(filtered.length)} / ${formatInt(errors.length)} kayıt`
      : `${formatInt(errors.length)} kayıt`;
  }
  if (clearButton) clearButton.hidden = !active;

  list.replaceChildren();

  if (errors.length === 0) {
    const empty = el("div", "empty-errors");
    empty.append(
      el("h4", "", "Bu veri setinde hata kaydı yok."),
      el(
        "p",
        "",
        `API ${formatInt(analysisTotal(data))} örnek için yanlış veya farklı tahmin döndürmüyor. Örnek sayısı veya veri seti değiştiğinde hatalar burada listelenir.`
      )
    );
    list.append(empty);
    return;
  }

  if (filtered.length === 0) {
    const empty = el("div", "empty-errors");
    empty.append(
      el("h4", "", "Bu filtrede hata yok."),
      el("p", "", "Seçili gerçek birim, tahmin ve zorluk türüne uyan bir kayıt bulunamadı. Filtreleri temizleyip tüm hataları görebilirsiniz.")
    );
    const clear = el("button", "secondary-btn secondary-btn--compact", "Filtreleri temizle");
    clear.type = "button";
    clear.addEventListener("click", resetErrorFilters);
    empty.append(clear);
    list.append(empty);
    return;
  }

  filtered.forEach((item) => list.append(buildErrorCard(item)));
}

function buildErrorCard(item) {
  const gercek = item.gercek === undefined || item.gercek === null ? "" : String(item.gercek);
  const tahmin = item.tahmin === undefined || item.tahmin === null ? "" : String(item.tahmin);
  const tur = item.tur === undefined || item.tur === null ? "" : String(item.tur);
  const metin = typeof item.metin === "string" ? item.metin : String(item.metin ?? "");
  const card = el("article", `error-card${tahmin === "insana_birak" ? " error-card--human" : ""}`);

  const top = el("div", "error-top");
  const meta = el("div", "error-meta");
  if (item.id !== undefined && item.id !== null) meta.append(el("span", "error-id", `#${item.id}`));
  meta.append(
    el("span", "type-badge", typeLabel(tur)),
    el("span", "error-score", `Güven ${formatScore(item.guven)} / 1,00`)
  );
  top.append(meta);
  if (metin.trim()) {
    const tryButton = el("button", "error-try-btn", "Bu metni dene");
    tryButton.type = "button";
    tryButton.addEventListener("click", () => classifyFromExternal(metin));
    top.append(tryButton);
  }
  card.append(top, el("p", "error-text", metin.trim() ? metin : "Metin boş."));

  const flow = el("div", "error-flow");
  const expectedWrap = el("span", "flow-item");
  expectedWrap.append(el("span", "flow-label", "Beklenen"));
  const expected = el("span", "flow-badge", metaFor(gercek).name);
  if (gercek) expected.dataset.unit = gercek;
  expectedWrap.append(expected);
  const arrow = el("span", "flow-arrow", "→");
  arrow.setAttribute("aria-hidden", "true");
  const predictedWrap = el("span", "flow-item");
  predictedWrap.append(el("span", "flow-label", "Tahmin"));
  const predicted = el("span", "flow-badge", metaFor(tahmin).name);
  if (tahmin) predicted.dataset.unit = tahmin;
  predictedWrap.append(predicted);
  flow.append(expectedWrap, arrow, predictedWrap);
  card.append(flow);

  if (typeof item.neden === "string" && item.neden.trim()) {
    const reason = el("p", "error-reason");
    reason.append(el("strong", "", "Neden: "), document.createTextNode(item.neden));
    card.append(reason);
  }
  return card;
}

/* ---------- Örnekler sekmesi ---------- */

function updateExamplesTabCount(count) {
  const badge = $("#examplesTabCount");
  if (!badge) return;
  if (count === null || count === undefined) {
    badge.textContent = "";
    badge.hidden = true;
    return;
  }
  badge.textContent = formatInt(count);
  badge.hidden = false;
}

function renderExamplesLoading() {
  const region = $("#examplesRegion");
  if (!region) return;
  const panel = el("div", "state-panel state-loading");
  panel.setAttribute("aria-busy", "true");
  const label = el("div", "loading-label");
  label.append(el("span", "loading-spinner"), document.createTextNode("Örnekler alınıyor..."));
  panel.append(
    label,
    el("span", "skeleton skeleton--sm"),
    el("span", "skeleton skeleton--block"),
    el("span", "skeleton skeleton--block")
  );
  region.replaceChildren(panel);
}

function renderExamplesError(error) {
  const region = $("#examplesRegion");
  if (!region) return;
  const panel = el("div", "state-panel state-panel--error");
  panel.append(
    el("h3", "state-title", "Örnekler alınamadı"),
    el("p", "state-text", errorMessageFor(error))
  );
  const retry = el("button", "secondary-btn secondary-btn--compact", "Tekrar dene");
  retry.type = "button";
  retry.addEventListener("click", refreshExamples);
  const actions = el("div", "state-actions");
  actions.append(retry);
  panel.append(actions);
  region.replaceChildren(panel);
}

async function refreshExamples() {
  if (state.examples.status === "loading") return;
  if (state.api.status !== "online") {
    const ok = await reconnectApi();
    if (!ok) {
      state.examples.data = null;
      state.examples.status = "error";
      updateExamplesTabCount(null);
      renderExamplesError(new ApiError("API'ye ulaşılamıyor.", { offline: true }));
      return;
    }
  }
  await loadExamples();
}

async function loadExamples() {
  if (state.examples.status === "loading") return;
  const region = $("#examplesRegion");
  if (!region) return;
  const button = $("#refreshExamplesBtn");
  const hadData = state.examples.status === "ready" && Array.isArray(state.examples.data);
  state.examples.status = "loading";
  setButtonBusy(button, true, "Yenileniyor...");
  if (!hadData) {
    updateExamplesTabCount(null);
    renderExamplesLoading();
  }
  try {
    const data = await apiExamples();
    state.examples.data = data;
    state.examples.status = "ready";
    updateExamplesTabCount(data.length);
    renderExamples(data);
  } catch (error) {
    state.examples.data = null;
    state.examples.status = "error";
    updateExamplesTabCount(null);
    renderExamplesError(error);
  } finally {
    setButtonBusy(button, false);
  }
}

function initExamplesEvents() {
  const button = $("#refreshExamplesBtn");
  if (button) button.addEventListener("click", refreshExamples);
}

function renderExamples(data) {
  const region = $("#examplesRegion");
  if (!region) return;
  const typeCodes = [...TYPES];
  data.forEach((item) => {
    if (item.tur && !typeCodes.includes(item.tur)) typeCodes.push(item.tur);
  });

  const toolbar = el("div", "examples-toolbar");
  const filters = el("div", "examples-filters");
  filters.setAttribute("role", "group");
  filters.setAttribute("aria-label", "Örnek filtreleri");
  filters.append(
    buildFilterField(
      "Birim",
      "exampleFilterBirim",
      "filter-field--unit",
      [{ value: "all", label: "Tüm birimler" }, ...LABELS.map((code) => ({ value: code, label: metaFor(code).name }))],
      state.examples.filter.birim,
      (value) => {
        state.examples.filter.birim = value;
        onExampleFilterChange();
      }
    ),
    buildFilterField(
      "Zorluk türü",
      "exampleFilterTur",
      "filter-field--type",
      [{ value: "all", label: "Tüm türler" }, ...typeCodes.map((code) => ({ value: code, label: typeLabel(code) }))],
      state.examples.filter.tur,
      (value) => {
        state.examples.filter.tur = value;
        onExampleFilterChange();
      }
    )
  );

  const meta = el("div", "examples-meta");
  const count = el("span");
  count.id = "examplesCountText";
  const clear = el("button", "filter-clear", "Filtreleri temizle");
  clear.type = "button";
  clear.id = "clearExampleFilters";
  clear.hidden = true;
  clear.addEventListener("click", resetExampleFilters);
  meta.append(count, clear);
  toolbar.append(filters, meta);

  const list = el("div", "example-grid");
  list.id = "exampleList";

  region.replaceChildren(toolbar, list);
  syncExampleSelects();
  renderExampleCards();
}

function syncExampleSelects() {
  const map = [
    ["exampleFilterBirim", "birim"],
    ["exampleFilterTur", "tur"],
  ];
  map.forEach(([selectId, key]) => {
    const select = document.getElementById(selectId);
    if (!select) return;
    const wanted = state.examples.filter[key];
    const exists = Array.from(select.options).some((option) => option.value === wanted);
    if (!exists) state.examples.filter[key] = "all";
    select.value = state.examples.filter[key];
  });
}

function onExampleFilterChange() {
  syncExampleSelects();
  renderExampleCards();
}

function resetExampleFilters() {
  state.examples.filter = { birim: "all", tur: "all" };
  syncExampleSelects();
  renderExampleCards();
}

function renderExampleCards() {
  const data = Array.isArray(state.examples.data) ? state.examples.data : [];
  const list = $("#exampleList");
  if (!list) return;
  const filter = state.examples.filter;
  const active = filter.birim !== "all" || filter.tur !== "all";
  const filtered = data.filter((item) => {
    if (filter.birim !== "all" && item.birim !== filter.birim) return false;
    if (filter.tur !== "all" && item.tur !== filter.tur) return false;
    return true;
  });

  const count = $("#examplesCountText");
  const clear = $("#clearExampleFilters");
  if (count) {
    count.textContent = active
      ? `${formatInt(filtered.length)} / ${formatInt(data.length)} örnek`
      : `${formatInt(data.length)} örnek`;
  }
  if (clear) clear.hidden = !active;

  list.replaceChildren();

  if (data.length === 0) {
    const empty = el("div", "empty-errors");
    empty.append(
      el("h4", "", "Örnek bulunamadı."),
      el("p", "", "API boş bir örnek listesi döndürdü. Veri seti eklendiğinde örnekler burada listelenir.")
    );
    list.append(empty);
    return;
  }

  if (filtered.length === 0) {
    const empty = el("div", "empty-errors");
    empty.append(
      el("h4", "", "Bu filtreye uyan örnek yok."),
      el("p", "", "Seçili birim ve zorluk türüne uyan bir örnek bulunamadı.")
    );
    const reset = el("button", "secondary-btn secondary-btn--compact", "Filtreleri temizle");
    reset.type = "button";
    reset.addEventListener("click", resetExampleFilters);
    empty.append(reset);
    list.append(empty);
    return;
  }

  filtered.forEach((item) => list.append(buildExampleCard(item)));
}

function buildExampleCard(item) {
  const meta = metaFor(item.birim);
  const card = el("button", "example-card");
  card.type = "button";
  card.setAttribute("aria-label", `Bu örneği sınıflandır: ${item.metin || "metin yok"}`);

  const top = el("div", "example-top");
  const unit = el("span", "unit-tag", meta.name);
  if (item.birim) unit.dataset.unit = item.birim;
  top.append(unit, el("span", "type-badge", typeLabel(item.tur)));
  if (item.id !== undefined && item.id !== null && item.id !== "") {
    top.append(el("span", "example-id", `#${item.id}`));
  }
  card.append(top, el("p", "example-text", item.metin.trim() ? item.metin : "Metin boş."));

  if (item.metin.trim()) {
    card.append(el("span", "example-action", "Bu metni dene"));
    card.addEventListener("click", () => classifyFromExternal(item.metin));
  } else {
    card.disabled = true;
  }
  return card;
}

/* ---------- Başlatma ---------- */

function init() {
  initTheme();
  initTabs();
  renderQuickExamples();
  initClassify();
  initConnectionEvents();
  initAnalysisEvents();
  initExamplesEvents();
  checkApi();
  setActiveTab(tabFromHash(), { updateHash: true });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

