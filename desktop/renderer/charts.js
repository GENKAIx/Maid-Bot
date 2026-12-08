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
// Не сделанная (v 0) — по k (server/src/panel.ts PanelPoint): skip — пропуск серой штриховкой (решение 13, красного нет),
// part — «2 из 3»: дуга доли p по кругу, today — сегодня, ещё не отмечено (пустой круг, подпись не «нет»).
const LP_DOT_TIP = { skip: "пропуск", today: "ещё не отмечено" };
function lpDotsSvg(ch, { w = 254, h = 40, mini = false } = {}) {
  const n = ch.points.length;
  const step = w / n;
  const r = Math.min(mini ? 6 : 8, step / 2 - 2);
  const out = [`<svg class="lp-chart lp-dots${mini ? " lp-mini" : ""}" viewBox="0 0 ${w} ${h}" role="img">`];
  if (ch.points.some((p) => p.k === "skip")) {
    out.push(`<defs><pattern id="lpHatch" width="3.5" height="3.5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="3.5" height="3.5" class="lp-hatch-bg"/><line x1="0" y1="0" x2="0" y2="3.5" class="lp-hatch"/></pattern></defs>`);
  }
  ch.points.forEach((p, i) => {
    const cx = i * step + step / 2;
    const cy = mini ? h / 2 : h / 2 - 4;
    const today = p.day === ch.today;
    const k = p.v === 0 && (p.k === "skip" || p.k === "part" || p.k === "today") ? p.k : "";
    const cls = p.v == null ? "rest" : p.v ? "done" : k === "today" ? "todo" : k || "miss";
    const tip = p.v == null ? "не по расписанию" : p.v ? "сделано" : k === "part" ? `отмечено ${Math.round((p.p ?? 0) * 100)} %` : LP_DOT_TIP[k] ?? "нет";
    out.push(`<circle class="lp-dot-c ${cls}${today ? " today" : ""}${today && p.v && ch.todayFrom != null ? " flash" : ""}" cx="${cx}" cy="${cy}" r="${p.v == null ? r / 3 : r}"><title>${esc(lpDayName(p.day))}: ${tip}</title></circle>`);
    // Доля «2 из 3» — дуга по кругу от верха по часовой (pathLength 1: длина дуги = доля).
    if (k === "part") out.push(`<circle class="lp-dot-part" cx="${cx}" cy="${cy}" r="${(r - 1.5).toFixed(2)}" pathLength="1" stroke-dasharray="${Math.max(0, Math.min(1, p.p ?? 0)).toFixed(3)} 1" transform="rotate(-90 ${cx} ${cy})"/>`);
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

// Полосы ночей (сон, решения владельца 01.12.2026): день — строка, ночь — горизонтальная полоса от отбоя (a) до подъёма (b)
// на шкале всех 24 часов (от 18:00 накануне до 18:00), время сверху; у каждой полосы время цифрами по бокам — «1:10 ▬▬ 8:30».
// Ночь без времени в записи — чёрточка (часы — в подсказке), время не выдумывается.
// Запись: сегодняшняя полоса вытягивается вправо от отбоя; ответ — полосы встают по очереди.
// В ящике свёрнутого виджета (mini) — одна сегодняшняя ночь на тех же 24 часах, время по бокам полосы, без отметок шкалы.
const LP_DAY_TICKS = [0, 6, 12, 18, 24]; // от 18:00: 18:00, 0:00, 6:00, 12:00, 18:00 — шкала всегда одна
/** Куски полосы на шкале 0..24: сон за правым краем (дневной 17:00–20:30, подъём после 18:00) продолжается с левого края той же
 *  строки — шкала не растягивается (08.12.2026, владелец; как segPieces сайта). Дольше суток — вся строка. */
function lpPieces(a, b) {
  const len = Math.min(24, b - a), s = ((a % 24) + 24) % 24, e = s + len;
  return e <= 24 ? [[s, e]] : [[s, 24], [0, e - 24]];
}
// Место под время ночи у каждого края шкалы: «18:00» (≈26 px при 9,5 px в ящике, ≈23 px при 8,5 px в панели) и зазор до полосы.
const LP_TIME_PAD = 27, LP_TIME_PAD_MINI = 31;
function lpNightsSvg(ch, { w = 254, h = 0, mini = false } = {}) {
  if (mini) return lpNightMini(ch, { w, h: h || 46 });
  const pts = ch.points;
  // По краям шкалы — место под время ночи (LP_TIME_PAD): полоса у самого края не загоняет «16:00» на себя.
  const left = 24, right = 4, head = 13, row = 16, pad = LP_TIME_PAD;
  const x = (t) => left + pad + (t / 24) * (w - left - right - 2 * pad);
  const H = head + pts.length * row + 2;
  const record = ch.todayFrom != null;
  const out = [`<svg class="lp-chart lp-nights" viewBox="0 0 ${w} ${H}" role="img">`];
  for (const t of LP_DAY_TICKS) {
    const tx = x(t).toFixed(1);
    const anchor = t === 0 ? "start" : t === 24 ? "end" : "middle";
    out.push(`<line class="lp-grid" x1="${tx}" x2="${tx}" y1="${head}" y2="${H - 1}"/><text class="lp-tick" x="${tx}" y="9" text-anchor="${anchor}">${lpClock(t + LP_NIGHT0)}</text>`);
  }
  pts.forEach((p, i) => {
    const by = head + i * row + 3, bh = row - 6;
    const ty = (by + bh - 1).toFixed(1);
    const today = p.day === ch.today;
    out.push(`<text class="lp-wd${today ? " today" : ""}" x="0" y="${ty}">${today ? "сег" : lpWeekday(p.day)}</text>`);
    if (p.a == null || p.b == null) {
      const what = p.v == null ? "нет записи" : `${lpFmt(p.v, ch.fmt)}, время не записано`;
      out.push(`<rect class="lp-none" x="${left}" y="${(by + bh / 2 - 1).toFixed(1)}" width="10" height="2" rx="1"><title>${esc(lpDayName(p.day))}: ${esc(what)}</title></rect>`);
      return;
    }
    const bed = lpClock(p.a + LP_NIGHT0), wake = lpClock(p.b + LP_NIGHT0);
    const cls = ["lp-night", today ? "today" : "", today && record ? "grow" : "", !record ? "rise" : ""].filter(Boolean).join(" ");
    // Ночь за правым краем — два куска (второй — с левого края, класс lp-wrap); отбой — у начала первого, подъём — у конца последнего.
    const parts = lpPieces(p.a, p.b);
    const x1 = x(parts[0][0]), x2 = Math.max(x(parts.at(-1)[0]) + 2, x(parts.at(-1)[1]));
    parts.forEach(([a, b], k) => {
      const r1 = x(a), r2 = Math.max(r1 + 2, x(b));
      out.push(`<rect class="${cls}${k ? " lp-wrap" : ""}" x="${r1.toFixed(1)}" y="${by}" width="${(r2 - r1).toFixed(1)}" height="${bh}" rx="${bh / 2}" data-i="${i}"${k ? "" : ' tabindex="0"'}><title>${esc(lpDayName(p.day))}: ${bed}–${wake}${p.v != null ? `, ${esc(lpFmt(p.v, ch.fmt))}` : ""}</title></rect>`);
    });
    // Ещё сон за этот день (дневной, 07.12.2026: PanelPoint.more) — полосы потоньше, время — в подсказке, без подписей;
    // за правым краем — продолжение с левого.
    for (const [a, b] of p.more ?? []) {
      for (const [c, d] of lpPieces(a, b)) {
        const m1 = x(c), m2 = Math.max(m1 + 2, x(d));
        out.push(`<rect class="lp-night lp-nap${today ? " today" : ""}${record ? "" : " rise"}" x="${m1.toFixed(1)}" y="${by + 2}" width="${(m2 - m1).toFixed(1)}" height="${bh - 4}" rx="${(bh - 4) / 2}" data-i="${i}"><title>${esc(lpDayName(p.day))}: ещё сон ${lpClock(a + LP_NIGHT0)}–${lpClock(b + LP_NIGHT0)}</title></rect>`);
      }
    }
    // Время по бокам полосы, всегда снаружи: отбой — слева, подъём — справа (место под него оставлено у краёв шкалы).
    out.push(`<text class="lp-ntime${today ? " today" : ""}" x="${(x1 - 3).toFixed(1)}" y="${ty}" text-anchor="end">${bed}</text><text class="lp-ntime${today ? " today" : ""}" x="${(x2 + 3).toFixed(1)}" y="${ty}" text-anchor="start">${wake}</text>`);
  });
  out.push("</svg>");
  return out.join("");
}
/** Ящик: сегодняшняя ночь на шкале 24 часов — полоса на тонкой дорожке и время по бокам («1:10 ▬ 8:30»), без отметок шкалы
 *  (решение владельца 01.12.2026: в узком ящике они только мешали). Нет времени сегодня — пусто. */
function lpNightMini(ch, { w, h }) {
  const t = ch.points.find((p) => p.day === ch.today && p.a != null && p.b != null);
  if (!t) return "";
  // Дорожка — между местами под время (02.12.2026: ночь 7:00–16:00 упиралась в край, и «16:00» ложилась на полосу).
  const pad = LP_TIME_PAD_MINI;
  const x = (v) => pad + (v / 24) * (w - 2 * pad);
  const bh = 10, by = Math.round((h - bh) / 2);
  const out = [`<svg class="lp-chart lp-nights lp-mini" viewBox="0 0 ${w} ${h}" role="img">`];
  out.push(`<rect class="lp-track" x="${pad}" y="${by + bh / 2 - 1}" width="${w - 2 * pad}" height="2" rx="1"/>`);
  // За правым краем — продолжение с левого (lpPieces); отбой — у начала первого куска, подъём — у конца последнего.
  const parts = lpPieces(t.a, t.b);
  const x1 = x(parts[0][0]), x2 = Math.max(x(parts.at(-1)[0]) + 2, x(parts.at(-1)[1]));
  parts.forEach(([a, b], k) => {
    const r1 = x(a), r2 = Math.max(r1 + 2, x(b));
    out.push(`<rect class="lp-night today${k ? " lp-wrap" : ""}${ch.todayFrom != null ? " grow" : " rise"}" x="${r1.toFixed(1)}" y="${by}" width="${(r2 - r1).toFixed(1)}" height="${bh}" rx="${bh / 2}" data-i="0"/>`);
  });
  out.push(`<text class="lp-val today" x="${(x1 - 4).toFixed(1)}" y="${by + bh - 1}" text-anchor="end">${lpClock(t.a + LP_NIGHT0)}</text><text class="lp-val today" x="${(x2 + 4).toFixed(1)}" y="${by + bh - 1}" text-anchor="start">${lpClock(t.b + LP_NIGHT0)}</text>`);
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
    return `${p.title}: ${t ? `сегодня с ${lpClock(t.a + LP_NIGHT0)} до ${lpClock(t.b + LP_NIGHT0)}` : "сегодня времени нет"}`;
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
