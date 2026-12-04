// Страница ожидания главного окна (wait.html): сервер ответил 5xx — main.js siteWait грузит её с параметрами
// code (код ответа), to (адрес, который не открылся), more ("1" — повтор уже назначен), bg, fg, bar (вид кнопок окна).
// Повторы ведёт main.js; «Повторить» — обычная ссылка на тот же адрес.

/** Текст облачка: { head, text }. Чистая функция — проверка в desktop/test/stress/main-502.test.cjs. */
function waitText(code, more) {
  const n = Number(code);
  // 502–504 — прокси не достучался до сервера: так бывает, пока идёт выкладка. Другой 5xx — ошибка самого сервера, с кодом.
  const proxy = n >= 502 && n <= 504;
  const head = !proxy ? `На сервере ошибка (${Number.isFinite(n) ? n : "?"}).` : more ? "Сервер обновляется." : "Сервер пока не отвечает.";
  return { head, text: more ? "Пробую открыть сайт ещё раз…" : "Сайт загрузится сам при следующем открытии окна." };
}

if (typeof document !== "undefined") {
  const q = new URLSearchParams(location.search);
  const hex = (v) => (/^#[0-9a-f]{6}$/i.test(v ?? "") ? v : null);
  const bg = hex(q.get("bg")), fg = hex(q.get("fg")), bar = Number(q.get("bar"));
  const root = document.documentElement;
  if (bg) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
    if (0.299 * r + 0.587 * g + 0.114 * b > 140) root.classList.add("light");
    root.style.setProperty("--bg", bg);
  }
  if (fg) root.style.setProperty("--text", fg);
  if (bar >= 24 && bar <= 96) root.style.setProperty("--bar", bar + "px");
  const t = waitText(q.get("code"), q.get("more") === "1");
  document.getElementById("head").textContent = t.head;
  document.getElementById("text").textContent = t.text;
  const again = /** @type {HTMLAnchorElement} */ (document.getElementById("again"));
  try {
    const to = new URL(q.get("to") ?? "");
    if (/^https?:$/.test(to.protocol)) again.href = to.href;
    else again.hidden = true;
  } catch { again.hidden = true; }
}

if (typeof module !== "undefined") module.exports = { waitText };
