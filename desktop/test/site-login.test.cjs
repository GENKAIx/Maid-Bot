// Один вход на программу (main.js: site-login:get / site-login:keep) — без Electron: сайт в главном окне получает ключ программы;
// вошли на сайте — это ключ программы; вышли на сайте — программа тоже выходит (виджет покажет форму); чужие окна — отказ;
// смена входа выбрасывает несданный счёт фич виджета (usage.drop) и несданные падения (crashes.drop, этап 5).
const fs = require("fs");
const src = fs.readFileSync(process.argv[2] ?? require("path").join(__dirname, "../src/main.js"), "utf8");
const cut = (from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
const code = cut("const keyOk", ";") + ";" + cut('ipcMain.on("site-login:get"', "const oneOf");

let bad = 0, n = 0;
const check = (ok, m) => { n++; if (!ok) { bad++; console.log("FAIL", m); } };
const handlers = {}, log = [];
const app = { id: "app" }, stranger = { id: "widget" };
const st = { saved: 0, changed: 0, dropped: 0, crashDropped: 0 };
const settings = { server: "https://maid.example", token: "tok-prog" };
const closed = []; // ключи, закрытые на сервере (dropKey)
const box = new Function(
  "ipcMain", "fromApp", "token", "settings", "maidLog", "saveSettings", "refreshTray", "broadcast", "usage", "crashes", "dropKey", "serverBase",
  // sitePending (main.js siteUse): программа сама сменила сайту ключ — здесь не меняла.
  // deskPrefsSoon — сверка настроек виджета с учётной записью после входа (deskprefs.js, test/stress/deskprefs.test.cjs): здесь пусто.
  "let loginStale = false, tokenEnc = '', sitePending = false; const deskPrefsSoon = () => {};" + code + "; return { get stale() { return loginStale; }, setEnc(v) { tokenEnc = v; } };",
)(
  { on: (name, fn) => (handlers[name] = fn) }, (e) => e.sender === app, () => settings.token, settings,
  (...a) => log.push(a.join(" ")), () => st.saved++, () => {}, (ch) => ch === "changed" && st.changed++,
  { drop: () => st.dropped++ },
  { drop: () => st.crashDropped++ },
  async (b, k) => closed.push([b, k]), () => settings.server,
);
// Как в Electron: ответ окну уходит при первом присваивании returnValue, дальше присваивания не доходят.
const get = (sender) => {
  let sent;
  const e = { sender, set returnValue(v) { if (sent === undefined) sent = v; } };
  handlers["site-login:get"](e);
  return sent;
};
const keep = (sender, t) => handlers["site-login:keep"]({ sender }, t);

try {
  check(get(app) === "tok-prog", "главное окно не получило ключ программы");
  check(get(stranger) === "" && log.some((l) => l.includes("просьба не из главного окна")), "чужое окно получило ключ");
  keep(app, "tok-prog");
  check(st.saved === 0 && st.dropped === 0, "тот же ключ пересохранён (или выброшен счёт фич)");
  keep(app, "tok-site");
  check(settings.token === "tok-site" && st.saved === 1 && st.changed === 1, "вход на сайте не стал ключом программы");
  check(log.some((l) => l.includes("вошли на сайте")), "вход на сайте: нет записи в журнале");
  check(st.dropped === 1, "вход другим ключом: несданный счёт фич не выброшен");
  check(st.crashDropped === 1, "вход другим ключом: несданные падения не выброшены");
  check(closed.length === 1 && closed[0][0] === "https://maid.example" && closed[0][1] === "tok-prog", `вход на сайте поверх живого ключа: прежний не закрыт (${JSON.stringify(closed)})`);
  keep(stranger, "");
  check(settings.token === "tok-site", "чужое окно смогло выйти из программы");
  keep(app, "x".repeat(5000));
  check(settings.token === "tok-site", "слишком длинный ключ принят");
  keep(app, "пароль");
  check(settings.token === "tok-site", "ключ не латиницей принят");
  keep(app, "");
  check(settings.token === "" && box.stale && st.changed === 2, "выход на сайте: программа не вышла или виджет не узнал");
  check(log.some((l) => l.includes("вышли на сайте — программа тоже вышла")), "выход: нет записи в журнале");
  keep(app, "");
  check(st.saved === 2 && st.dropped === 2, "повторный выход пересохранил настройки; выход должен выбросить счёт фич один раз");
  keep(app, "tok-again");
  check(settings.token === "tok-again" && !box.stale, "повторный вход на сайте не вернул программу");
  check(closed.length === 1, "вход после выхода: закрывать нечего");
} catch (e) {
  check(false, `тест оборвался: ${e?.stack ?? e}`);
}
console.log(`${n - bad}/${n}`);
process.exit(bad ? 1 : 0);
