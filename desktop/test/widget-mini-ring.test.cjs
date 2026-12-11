// Кольцо свёрнутой карточки: планы и привычки даты, дуга, галочка в контуре и пустое кольцо.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { widgetSrc } = require("./helpers/widget-src.cjs");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, "renderer", f), "utf8");
const widget = widgetSrc(), css = read("style.css"), html = read("widget.html");

const ring = widget.match(/\nfunction miniRing\([^]*?\n\}/)?.[0];
const progress = widget.match(/\nfunction miniProgress\([^]*?\n\}/)?.[0];
check(ring, "нет miniRing в widget.js");
check(progress, "нет miniProgress в widget.js");
const ctx = {};
vm.createContext(ctx);
try { vm.runInContext(`${ring ?? ""}\n${progress ?? ""}\nthis.ring = miniRing; this.progress = miniProgress;`, ctx); } catch (e) { check(false, `код не разобрался: ${e?.message ?? e}`); }

if (ctx.ring) {
  const R = (d, t) => ctx.ring(d, t);
  let r = R(11, 27);
  check(!r.full && !r.empty, `11 из 27 — не тот вид: ${JSON.stringify(r)}`);
  check(Math.abs(r.part - 11 / 27) < 1e-9, `доля дуги: ${r.part}`);
  check(r.label === "Сделано 11 из 27", `подсказка: ${r.label}`);
  r = R(1, 24);
  check(r.label === "Сделано 1 из 24", `1 из 24: ${JSON.stringify(r)}`);
  r = R(24, 24);
  check(r.full && r.part === 1 && !r.empty, `всё сделано: ${JSON.stringify(r)}`);
  check(r.label === "Сделано 24 из 24", `всё сделано, подсказка: ${r.label}`);
  r = R(0, 0);
  check(r.empty && r.part === 0 && !r.full && r.label === "", `дел нет — пустое кольцо без знака: ${JSON.stringify(r)}`);
  r = R(0, 5);
  check(!r.empty && !r.full && r.part === 0, `ничего не сделано: ${JSON.stringify(r)}`);
  r = R(7, 5); // гонка перерисовки: сделано больше, чем всего, — не больше полного
  check(r.part === 1 && r.full, `сделано больше всего: ${JSON.stringify(r)}`);
}

if (ctx.progress) {
  const day = "2026-12-11";
  const data = {
    day, plan_progress: { done: 2, total: 3 },
    tasks: [{ due_date: day }], done_today: [{ id: 33 }],
    habits: [{ status: "done" }, { status: "skipped" }, { status: null, count: 1, need: 2 }],
    habits_later: [{ id: 91 }],
    events: [{ id: 1, date_iso: day, status: "active" }],
    done_fresh: [{ id: 1, date_iso: day }, { id: 7, date_iso: day }, { id: 7, date_iso: day }, { id: 8, date_iso: "2026-12-12" }],
  };
  const verify = (snapshot, done, total, message) => {
    const r = ctx.progress(snapshot);
    check(r.done === done && r.total === total, `${message}: ${JSON.stringify(r)}`);
  };
  verify(data, 3, 6, "только планы и привычки сегодня; пропуск и частичная отметка не выполнены");
  data.habits[2].status = "done";
  verify(data, 4, 6, "последняя отметка привычки ×N сразу видна");
  verify({ ...data, plan_progress: undefined }, 3, 5, "старый сервер: недавние планы без дублей и чужих дат");
  verify({ ...data, day: "2026-12-12", plan_progress: { done: 0, total: 0 }, habits: [] }, 0, 0, "новые сутки сбрасывают счёт");
}

// renderMini ставит кольцо из miniRing, без дроби; подсказка и aria-label — с числами.
const mini = widget.match(/\nfunction renderMini\([^]*?\n\}/)?.[0] ?? "";
check(/miniProgress\(data\)/.test(mini) && /miniRing\(done, total\)/.test(mini), "renderMini не берёт дневной счёт из miniProgress");
check(!/\$\{done\}\/\$\{total\}/.test(mini), "renderMini снова пишет дробь в кольцо");
check(/setAttribute\("aria-label"/.test(mini) && /ring\.label/.test(mini), "у кнопки кольца нет aria-label с числами");
check(/classList\.toggle\("full", ring\.full\)/.test(mini) && /classList\.toggle\("empty", ring\.empty\)/.test(mini), "кнопка кольца не знает «всё сделано» / «дел нет»");

// Тонкая галочка и контур занимают ту же кнопку, что и обычное кольцо.
check(/\.mini \.mini-open \{[^}]*width: 42px; height: 42px;[^}]*flex: none/.test(css), "кнопка кольца не фиксированного размера");
check(/class="mini-complete"[^>]*><circle[^>]*\/><path/.test(html) && /\.mini-open\.full \.mini-complete \{ display: block; \}/.test(css), "нет SVG-галочки с контуром");
check(/\.mini-open\.empty \.mini-ring \{ opacity:/.test(css), "дел нет — кольцо не бледнеет");
check(/\.mini-open:not\(\.progress\) \.mini-ring \.arc[^}]*display: none/.test(css), "пустая дуга должна быть скрыта");
check(/id="miniOpen"[^>]*aria-label=/.test(html), "у кнопки кольца в разметке нет aria-label");

console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
