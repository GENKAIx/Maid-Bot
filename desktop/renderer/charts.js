// Маленькие графики левой панели виджета (leftpanel.js): столбики, линия, точки серии, числа с чипом. Обычный JS + SVG, без React,
// по правилам главы 8 docs/ДИЗАЙН.md и ревью docs/review/ревью-левой-панели-v3-2026-11-30.html: одна ось, сегодня — цветом акцента,
// остальное — одним спокойным цветом, подписаны только сегодня и лучший день (остальное — подсказкой), пунктир — цель или норма.
// Движение задаётся CSS-переменными (style.css, блок «левая панель»): анимируется только то, что изменилось.

/** Число в формате панели (сервер: panel.ts PanelFmt). sign — со знаком «+ / −». */
function lpFmt(v, fmt, sign = false) {
  if (v == null || !Number.isFinite(v)) return "—";
  const minus = v < 0;
  const a = Math.abs(v);
  const dec = (x) => x.toLocaleString("ru-RU", { maximumFractionDigits: 1 });
  let s;
  if (fmt === "hm") {
    const t = Math.round(a);
    const h = Math.floor(t / 60), m = t % 60;
    s = h && m ? `${h} ч ${m} мин` : h ? `${h} ч` : `${m} мин`;
  } else if (fmt === "rub") s = `${Math.round(a).toLocaleString("ru-RU")} ₽`;
  else if (fmt === "kg") s = `${dec(a)} кг`;
  else if (fmt === "x10") s = `${dec(a)}/10`;
  else if (fmt === "dec") s = dec(a);
  else s = Math.round(a).toLocaleString("ru-RU");
  return (minus ? "−" : sign && a ? "+" : "") + s;
}
const LP_MON = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const LP_WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const lpYmd = (key) => key.split("-").map(Number);
/** «24–30 ноября», через месяц — «28 ноября – 4 декабря», один день — «30 ноября». */
function lpPeriod(from, to) {
  const [, m1, d1] = lpYmd(from);
  const [, m2, d2] = lpYmd(to);
  if (from === to) return `${d2} ${LP_MON[m2 - 1]}`;
  return m1 === m2 ? `${d1}–${d2} ${LP_MON[m2 - 1]}` : `${d1} ${LP_MON[m1 - 1]} – ${d2} ${LP_MON[m2 - 1]}`;
}
const lpWeekday = (key) => { const [y, m, d] = lpYmd(key); return LP_WD[new Date(y, m - 1, d).getDay()]; };
/** Подпись дня в подсказке: «пт, 27 ноября». */
const lpDayName = (key) => { const [, m, d] = lpYmd(key); return `${lpWeekday(key)}, ${d} ${LP_MON[m - 1]}`; };

/** Чип разницы: хорошо — залитый с ✓, плохо — контурный с !, без разницы — серый (цвет никогда не один). */
function lpChip(n) {
  if (!n.delta) return "";
  const mark = n.delta === "good" ? "✓" : n.delta === "bad" ? "!" : "=";
  return `<span class="lp-chip ${n.delta}"><i>${mark}</i>${esc(lpFmt(n.v, n.fmt, true))}</span>`;
}

// Столбики: points [{day, v}], v = null — записи нет (пустое место, не ноль). Высота 0..max, ось снизу.
// todayFrom — запись: остальные стоят, сегодняшний дорастает от прежней высоты (--from); иначе (ответ) — встают по очереди.
function lpBarsSvg(ch, { w = 254, h = 104, mini = false } = {}) {
  const pts = ch.points;
  const top = mini ? 4 : 18, axis = mini ? h - 2 : h - 16;
  const vals = pts.map((p) => p.v ?? 0);
  const max = Math.max(1, ...vals, ch.goal?.v ?? 0);
  const n = pts.length;
  const slot = w / n;
  const bw = Math.min(mini ? 9 : 22, slot * 0.62);
  const y = (v) => axis - (v / max) * (axis - top);
  const record = ch.todayFrom != null;
  const best = pts.reduce((b, p, i) => ((p.v ?? -Infinity) > (pts[b].v ?? -Infinity) ? i : b), 0);
  const out = [`<svg class="lp-chart lp-bars${mini ? " lp-mini" : ""}" viewBox="0 0 ${w} ${h}" role="img">`];
  out.push(`<line class="lp-axis" x1="0" x2="${w}" y1="${axis + 0.5}" y2="${axis + 0.5}"/>`);
  if (ch.goal && !mini) {
    const gy = y(ch.goal.v);
    // Подпись нормы — слева над пунктиром: справа подписан сегодняшний столбик.
    out.push(`<line class="lp-goal" x1="0" x2="${w}" y1="${gy}" y2="${gy}"/><text class="lp-goal-t" x="0" y="${gy - 3}">${esc(ch.goal.label)}</text>`);
  } else if (ch.goal && mini) out.push(`<line class="lp-goal" x1="0" x2="${w}" y1="${y(ch.goal.v)}" y2="${y(ch.goal.v)}"/>`);
  pts.forEach((p, i) => {
    const x = i * slot + (slot - bw) / 2;
    const cx = x + bw / 2;
    const today = p.day === ch.today;
    if (p.v == null) {
      out.push(`<rect class="lp-none" x="${x}" y="${axis - 2}" width="${bw}" height="2" rx="1"><title>${esc(lpDayName(p.day))}: нет записи</title></rect>`);
    } else {
      const bh = Math.max(p.v > 0 ? 2 : 0, axis - y(p.v));
      const from = today && record ? Math.min(1, (ch.todayFrom || 0) / Math.max(p.v, 1e-9)) : 0;
      const cls = ["lp-bar", today ? "today" : "", today && ch.partial ? "partial" : "", today && record ? "grow" : "", !record ? "rise" : ""].filter(Boolean).join(" ");
      out.push(`<rect class="${cls}" x="${x}" y="${axis - bh}" width="${bw}" height="${bh}" rx="${mini ? 2 : 4}" data-i="${i}" data-gf="${from.toFixed(3)}" tabindex="${mini ? -1 : 0}"><title>${esc(lpDayName(p.day))}: ${esc(lpFmt(p.v, ch.fmt))}</title></rect>`);
      // Подписаны только сегодня и лучший день (остальное — подсказкой). Сегодняшняя подпись бежит вместе со столбиком.
      if (!mini && (today || i === best)) out.push(`<text class="lp-val${today ? " today" : ""}" x="${cx}" y="${axis - bh - 4}" text-anchor="middle"${today ? ` data-count="${p.v}"` : ""}>${esc(lpFmt(p.v, ch.fmt))}</text>`);
    }
    if (!mini) out.push(`<text class="lp-wd${today ? " today" : ""}" x="${cx}" y="${h - 3}" text-anchor="middle">${today ? "сег" : lpWeekday(p.day)}</text>`);
  });
  out.push("</svg>");
  return out.join("");
}

// Линия (вес за 30 дней): шкала не от нуля, точки только там, где есть запись; новый отрезок дорисовывается, новая точка падает.
function lpLineSvg(ch, { w = 254, h = 104, mini = false } = {}) {
  const pts = ch.points.map((p, i) => ({ ...p, i })).filter((p) => p.v != null);
  const out = [`<svg class="lp-chart lp-line${mini ? " lp-mini" : ""}" viewBox="0 0 ${w} ${h}" role="img">`];
  if (!pts.length) return out.join("") + "</svg>";
  const vs = pts.map((p) => p.v).concat(ch.goal ? [ch.goal.v] : []);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (hi - lo < 1) { lo -= 0.5; hi += 0.5; }
  const pad = mini ? 4 : 16;
  const n = ch.points.length;
  const x = (i) => (n <= 1 ? w / 2 : 6 + (i / (n - 1)) * (w - 12));
  const y = (v) => pad + (1 - (v - lo) / (hi - lo)) * (h - pad * 2);
  if (ch.goal) out.push(`<line class="lp-goal" x1="0" x2="${w}" y1="${y(ch.goal.v)}" y2="${y(ch.goal.v)}"/>${mini ? "" : `<text class="lp-goal-t" x="0" y="${y(ch.goal.v) - 3}">${esc(ch.goal.label)}</text>`}`);
  const last = pts.at(-1);
  const fresh = last.day === ch.today && ch.todayFrom != null;
  const old = fresh ? pts.slice(0, -1) : pts;
  const d = (list) => list.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(" ");
  if (old.length > 1) out.push(`<path class="lp-path" d="${d(old)}" pathLength="1"/>`);
  if (fresh && old.length) out.push(`<path class="lp-path fresh" d="${d([old.at(-1), last])}" pathLength="1"/>`);
  for (const p of pts) {
    const isLast = p === last;
    out.push(`<circle class="lp-pt${isLast ? " today" : ""}${isLast && fresh ? " drop" : ""}" cx="${x(p.i)}" cy="${y(p.v)}" r="${isLast ? (mini ? 3 : 4) : mini ? 1.6 : 2.4}" tabindex="${mini || isLast ? -1 : 0}"><title>${esc(lpDayName(p.day))}: ${esc(lpFmt(p.v, ch.fmt))}</title></circle>`);
  }
  // Подпись — левее точки, по ту сторону, откуда линия не приходит (иначе ложится на неё).
  if (!mini) {
    const prev = pts.at(-2), below = prev ? prev.v > last.v : y(last.v) < 20;
    const ty = below ? Math.min(h - 2, y(last.v) + 15) : Math.max(10, y(last.v) - 9);
    out.push(`<text class="lp-val today" x="${(x(last.i) - 6).toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="end">${esc(lpFmt(last.v, ch.fmt))}</text>`);
  }
  out.push("</svg>");
  return out.join("");
}

// Точки привычки: две недели, v = 1 — сделано, 0 — нет, null — не по расписанию; сегодняшняя вспыхивает, если её только что отметили.
function lpDotsSvg(ch, { w = 254, h = 40, mini = false } = {}) {
  const n = ch.points.length;
  const step = w / n;
  const r = Math.min(mini ? 6 : 8, step / 2 - 2);
  const out = [`<svg class="lp-chart lp-dots${mini ? " lp-mini" : ""}" viewBox="0 0 ${w} ${h}" role="img">`];
  ch.points.forEach((p, i) => {
    const cx = i * step + step / 2;
    const cy = mini ? h / 2 : h / 2 - 4;
    const today = p.day === ch.today;
    const cls = p.v == null ? "rest" : p.v ? "done" : "miss";
    out.push(`<circle class="lp-dot-c ${cls}${today ? " today" : ""}${today && p.v && ch.todayFrom != null ? " flash" : ""}" cx="${cx}" cy="${cy}" r="${p.v == null ? r / 3 : r}"><title>${esc(lpDayName(p.day))}: ${p.v == null ? "не по расписанию" : p.v ? "сделано" : "нет"}</title></circle>`);
    if (!mini && (i % 7 === 0 || today)) out.push(`<text class="lp-wd${today ? " today" : ""}" x="${cx}" y="${h - 1}" text-anchor="middle">${today ? "сег" : lpWeekday(p.day)}</text>`);
  });
  out.push("</svg>");
  return out.join("");
}

function lpChartSvg(ch, opt) {
  return ch.type === "line" ? lpLineSvg(ch, opt) : ch.type === "dots" ? lpDotsSvg(ch, opt) : ch.type === "nights" ? lpNightsSvg(ch, opt) : lpBarsSvg(ch, opt);
}

/** Час суток (0..24, дробный) — «0:40», «23:05». */
function lpClock(h) {
  const v = ((h % 24) + 24) % 24;
  let H = Math.floor(v), M = Math.round((v - H) * 60);
  if (M === 60) { H = (H + 1) % 24; M = 0; }
  return `${H}:${String(M).padStart(2, "0")}`;
}
const LP_NIGHT0 = 18; // ночи — в часах от 18:00 накануне (сервер: sleeptime.ts NIGHT_START)

// Полосы ночей (сон, решения владельца 01.12.2026): день — строка, ночь — горизонтальная полоса от отбоя (a) до подъёма (b),
// шкала времени сверху. Ночь без времени в записи — чёрточка в начале строки (часы — в подсказке), время не выдумывается.
// Запись: сегодняшняя полоса вытягивается вправо от отбоя; ответ — полосы встают по очереди. Время сегодняшней ночи — строкой
// под графиком (lpNightLine), не на нём: справа от полосы оно не помещалось.
// В ящике свёрнутого виджета (mini) — одна сегодняшняя ночь со временем на концах поверх обычной (usual — «Ложусь / Встаю»).
function lpNightsSvg(ch, { w = 254, h = 0, mini = false, usual = null } = {}) {
  if (mini) return lpNightMini(ch, { w, h: h || 46, usual });
  const pts = ch.points;
  const known = pts.filter((p) => p.a != null && p.b != null);
  const left = 26, right = 4, head = 13, row = 16;
  let lo = Math.floor(Math.min(...known.map((p) => p.a))), hi = Math.ceil(Math.max(...known.map((p) => p.b)));
  if (!known.length) { lo = 5; hi = 14; }
  while (hi - lo < 6) { if (lo > 0) lo--; if (hi - lo < 6 && hi < 24) hi++; }
  const x = (t) => left + ((t - lo) / (hi - lo)) * (w - left - right);
  const H = head + pts.length * row + 2;
  const record = ch.todayFrom != null;
  const out = [`<svg class="lp-chart lp-nights" viewBox="0 0 ${w} ${H}" role="img">`];
  const step = hi - lo <= 8 ? 2 : 3;
  for (let t = lo; t <= hi; t++) {
    if ((t + LP_NIGHT0) % step) continue;
    const tx = x(t).toFixed(1);
    out.push(`<line class="lp-grid" x1="${tx}" x2="${tx}" y1="${head}" y2="${H - 1}"/><text class="lp-tick" x="${tx}" y="9" text-anchor="middle">${lpClock(t + LP_NIGHT0)}</text>`);
  }
  pts.forEach((p, i) => {
    const y0 = head + i * row, bh = row - 5, by = y0 + 3;
    const today = p.day === ch.today;
    out.push(`<text class="lp-wd${today ? " today" : ""}" x="0" y="${(by + bh - 1).toFixed(1)}">${today ? "сег" : lpWeekday(p.day)}</text>`);
    if (p.a == null || p.b == null) {
      const what = p.v == null ? "нет записи" : `${lpFmt(p.v, ch.fmt)}, время не записано`;
      out.push(`<rect class="lp-none" x="${left}" y="${(by + bh / 2 - 1).toFixed(1)}" width="10" height="2" rx="1"><title>${esc(lpDayName(p.day))}: ${esc(what)}</title></rect>`);
      return;
    }
    const x1 = x(p.a), x2 = Math.max(x1 + 2, x(p.b));
    const range = `${lpClock(p.a + LP_NIGHT0)}–${lpClock(p.b + LP_NIGHT0)}`;
    const cls = ["lp-night", today ? "today" : "", today && record ? "grow" : "", !record ? "rise" : ""].filter(Boolean).join(" ");
    out.push(`<rect class="${cls}" x="${x1.toFixed(1)}" y="${by}" width="${(x2 - x1).toFixed(1)}" height="${bh}" rx="${bh / 2}" data-i="${i}" tabindex="0"><title>${esc(lpDayName(p.day))}: ${range}${p.v != null ? `, ${esc(lpFmt(p.v, ch.fmt))}` : ""}</title></rect>`);
  });
  out.push("</svg>");
  return out.join("");
}
/** Строка под полосами: «Сегодня 1:10–8:30 · обычно ~1:05–8:15» (обычно — среднее за эти дни, до 5 минут). */
function lpNightLine(ch, usual) {
  const t = ch.points.find((p) => p.day === ch.today && p.a != null && p.b != null);
  const parts = [];
  if (t) parts.push(`Сегодня <b>${lpClock(t.a + LP_NIGHT0)}–${lpClock(t.b + LP_NIGHT0)}</b>`);
  if (usual) parts.push(`${t ? "обычно" : "Обычно"} ~${lpClock(usual.bed)}–${lpClock(usual.wake)}`);
  return parts.join(" · ");
}
/** Ящик: сегодняшняя ночь (акцент) поверх обычной (светлая подложка), время на концах, шкала снизу. Нет времени сегодня — обычная. */
function lpNightMini(ch, { w, h, usual }) {
  const t = ch.points.find((p) => p.day === ch.today && p.a != null && p.b != null);
  const off = (v) => (v - LP_NIGHT0 + 24) % 24;
  const u = usual ? [off(usual.bed), off(usual.wake) <= off(usual.bed) ? off(usual.wake) + 24 : off(usual.wake)] : null;
  const ends = [t?.a, t?.b, u?.[0], u?.[1]].filter((v) => v != null);
  if (!ends.length) return "";
  let lo = Math.floor(Math.min(...ends)) - 1, hi = Math.ceil(Math.max(...ends)) + 1;
  lo = Math.max(0, lo); hi = Math.min(24, hi);
  const x = (v) => 2 + ((v - lo) / (hi - lo)) * (w - 4);
  const by = 15, bh = 10;
  const out = [`<svg class="lp-chart lp-nights lp-mini" viewBox="0 0 ${w} ${h}" role="img">`];
  out.push(`<line class="lp-axis" x1="0" x2="${w}" y1="${by + bh / 2}" y2="${by + bh / 2}"/>`);
  if (u) out.push(`<rect class="lp-usual" x="${x(u[0]).toFixed(1)}" y="${by - 2}" width="${(x(u[1]) - x(u[0])).toFixed(1)}" height="${bh + 4}" rx="${(bh + 4) / 2}"><title>Обычно: ${lpClock(usual.bed)}–${lpClock(usual.wake)}</title></rect>`);
  if (t) {
    const x1 = x(t.a), x2 = Math.max(x1 + 2, x(t.b));
    out.push(`<rect class="lp-night today${ch.todayFrom != null ? " grow" : " rise"}" x="${x1.toFixed(1)}" y="${by}" width="${(x2 - x1).toFixed(1)}" height="${bh}" rx="${bh / 2}" data-i="0"/>`);
    out.push(`<text class="lp-val today" x="${x1.toFixed(1)}" y="${by - 5}" text-anchor="start">${lpClock(t.a + LP_NIGHT0)}</text><text class="lp-val today" x="${x2.toFixed(1)}" y="${by - 5}" text-anchor="end">${lpClock(t.b + LP_NIGHT0)}</text>`);
  }
  if (u) out.push(`<text class="lp-tick" x="${x(u[0]).toFixed(1)}" y="${h - 2}" text-anchor="start">обычно ${lpClock(usual.bed)}–${lpClock(usual.wake)}</text>`);
  out.push("</svg>");
  return out.join("");
}

/** Текст графика для экранного диктора: «Сон за 7 дней: сегодня 7 ч 20 мин, лучший — пт, 27 ноября». */
function lpChartLabel(p) {
  const ch = p.chart;
  if (!ch) return p.title;
  const known = ch.points.filter((x) => x.v != null);
  const today = ch.points.find((x) => x.day === ch.today && x.v != null);
  if (ch.type === "nights") {
    const t = ch.points.find((x) => x.day === ch.today && x.a != null);
    return `${p.title}: ${t ? `сегодня с ${lpClock(t.a + LP_NIGHT0)} до ${lpClock(t.b + LP_NIGHT0)}` : "сегодня времени нет"}${p.times ? `, обычно ложусь около ${lpClock(p.times.bed)}, встаю около ${lpClock(p.times.wake)}` : ""}`;
  }
  if (ch.type === "dots") return `${p.title}: сделано ${known.filter((x) => x.v).length} из ${known.length} дней`;
  const best = known.reduce((b, x) => (b && b.v >= x.v ? b : x), null);
  return `${p.title}: ${today ? `сегодня ${lpFmt(today.v, ch.fmt)}` : "сегодня записи нет"}${best && ch.type === "bars" ? `, больше всего — ${lpDayName(best.day)}` : ""}`;
}

/** Окно виджета запрещает встроенные style="…" (CSP style-src 'self') — переменные анимации и цвета ставятся из JS после вставки:
 *  data-i → --i (порядок столбика), data-gf → --from (с какой доли дорастает сегодня), data-mc → --mc (цвет режима), data-bg → фон. */
function lpStyle(root) {
  for (const el of root.querySelectorAll("[data-i]")) el.style.setProperty("--i", el.dataset.i);
  for (const el of root.querySelectorAll("[data-gf]")) el.style.setProperty("--from", el.dataset.gf);
  for (const el of root.querySelectorAll("[data-mc]")) el.style.setProperty("--mc", el.dataset.mc);
  for (const el of root.querySelectorAll("[data-bg]")) el.style.background = el.dataset.bg;
}

/** Бегущее число (0,9 с, замедление к концу, каждый кадр в формате ru-RU). Без движения — сразу итог. */
function lpCount(el, from, to, fmt, ms = 900) {
  if (!el) return;
  if (from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) return void (el.textContent = lpFmt(to, fmt));
  const t0 = performance.now();
  const frame = (t) => {
    if (!el.isConnected) return;
    const k = Math.min(1, (t - t0) / ms);
    const e = 1 - (1 - k) ** 3;
    const v = from + (to - from) * e;
    el.textContent = lpFmt(fmt === "kg" || fmt === "dec" || fmt === "x10" ? Math.round(v * 10) / 10 : Math.round(v), fmt);
    if (k < 1) requestAnimationFrame(frame);
  };
  el.textContent = lpFmt(from, fmt);
  requestAnimationFrame(frame);
}
