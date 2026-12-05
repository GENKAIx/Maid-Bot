// Закончить и удалить привычку из меню виджета (habitmark.js editHabit, 05.12.2026): «⏸ Закончить привычку» — салют, как «Курс
// пройден» (habitparty.js hpFinishSalute → hpSaluteFrom), только по щелчку и только когда сервер закончил её сейчас (вернул undo);
// повторное «Закончить» (undo нет) — без салюта. Свёрнута, спит, эффекты «Тихо» — без салюта. «× Удалить» — «она в корзине на сайте».
// Запуск: node desktop/test/widget-habit-finish.test.cjs
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const read = (f) => fs.readFileSync(path.join(__dirname, "..", "renderer", f), "utf8").replace(/\r\n/g, "\n");
const fn = (src, name) => src.match(new RegExp(`\\n(?:async )?function ${name}\\([^]*?\\n\\}\\n`))?.[0] ?? "";
const edit = fn(read("habitmark.js"), "editHabit");
const fin = fn(read("habitparty.js"), "hpFinishSalute");
check(edit && fin, "нет editHabit (habitmark.js) или hpFinishSalute (habitparty.js)");

function make({ reply, fail = null, cfg = {}, collapsed = false, napping = false } = {}) {
  const log = { salute: [], said: [], tracks: [], api: [], fly: 0 };
  const cls = new Set();
  const mark = { isConnected: true };
  const li = {
    offsetHeight: 30, style: {}, querySelector: (q) => (q === ".mark" ? mark : null),
    classList: { add: (c) => { cls.add(c); if (c === "fly") log.fly++; }, remove: (c) => cls.delete(c) },
  };
  const ctx = vm.createContext({
    cfg, collapsed, napping, log, li, mark,
    $: (q) => (q === "#face" ? {} : null),
    maid: {
      track: (id) => log.tracks.push(id), changed() {},
      api: async (m, url, body) => { log.api.push({ url, body }); if (fail) throw new Error(fail); return reply; },
    },
    hpSaluteFrom: (from) => log.salute.push(from),
    say: (text, o) => log.said.push({ text, buttons: o?.buttons ?? [] }),
    popTone() {}, load() {}, undoHabit() {}, errText: (e) => String(e),
    setTimeout: (f) => { f(); return 0; },
  });
  vm.runInContext(fin + edit, ctx);
  return { ctx, log, cls };
}
const H = { id: 7, title: "Зарядка" };
const run = async (o, act = "finish") => { const t = make(o); await t.ctx.editHabit(H, act, t.ctx.li); return t; };

(async () => {
  // Закончили сейчас — салют один раз, от отметки строки; строка улетает; облачко со словами и «↩ Вернуть».
  {
    const { log, ctx } = await run({ reply: { id: 7, undo: 41 } });
    check(log.api[0]?.url === "/api/habits/7" && log.api[0].body.finish === true, `закончить — POST {finish:true} (${JSON.stringify(log.api)})`);
    check(log.salute.length === 1 && log.salute[0].length === 1 && log.salute[0][0] === ctx.mark, `закончили — один салют от отметки строки (${log.salute.length})`);
    check(log.tracks.join() === "maid.party.salute", `салют — в счётчик maid.party.salute (${log.tracks})`);
    check(log.fly === 1, "строка улетает");
    check(/«Истории привычек»/.test(log.said[0]?.text) && log.said[0].buttons[0]?.text === "↩ Вернуть", `облачко «Закончила…» с «↩ Вернуть» (${log.said[0]?.text})`);
  }
  // Повторное «Закончить» — уже закончена, undo нет: без салюта и без счётчика.
  {
    const { log } = await run({ reply: { id: 7, undo: null } });
    check(log.salute.length === 0 && log.tracks.length === 0 && log.fly === 1, `undo нет — салюта нет (${log.salute.length})`);
  }
  // Свёрнута, спит, эффекты «Тихо» — без салюта, строка всё равно улетает.
  for (const [what, o] of [["свёрнута", { collapsed: true }], ["спит", { napping: true }], ["эффекты «Тихо»", { cfg: { fx: "quiet" } }]]) {
    const { log } = await run({ reply: { id: 7, undo: 41 }, ...o });
    check(log.salute.length === 0 && log.fly === 1, `${what} — без салюта (${log.salute.length})`);
  }
  // Ошибка сервера — ни салюта, ни улёта.
  {
    const { log, cls } = await run({ fail: "сеть" });
    check(log.salute.length === 0 && !cls.has("fly"), "ошибка — ни салюта, ни улёта");
  }
  // Удалить — без салюта; слова про корзину на сайте, «↩ Вернуть» остаётся.
  {
    const { log } = await run({ reply: { id: 7, status: "stopped", undo: 42 } }, "delete");
    check(log.api[0]?.body.status === "stopped", "удалить — POST {status:\"stopped\"}");
    check(log.salute.length === 0 && log.fly === 1, "удалить — без салюта, строка улетает");
    check(log.said[0]?.text === "Удалила привычку «Зарядка» — она в корзине на сайте." && log.said[0].buttons[0]?.text === "↩ Вернуть", `облачко удаления (${log.said[0]?.text})`);
  }
  // Без напоминаний — без салюта и без улёта.
  {
    const { log } = await run({ reply: { id: 7, undo: null } }, "quiet");
    check(log.salute.length === 0 && log.fly === 0, "без напоминаний — ни салюта, ни улёта");
  }
  console.log(`${n - bad}/${n}`);
  process.exit(bad ? 1 : 0);
})();
