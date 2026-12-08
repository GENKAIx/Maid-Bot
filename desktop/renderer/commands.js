// Команды через «/» в строке чата виджета (решение 88, владелец 08.12.2026: «чтобы в чат можно было отправить команду по типу
// "/уборка" и запускался этот режим… при написании "/" сразу выводятся варианты команд»).
// Набрали «/» — над строкой список команд (имя и что делает), он сужается по мере набора; ↑ / ↓ — выбор, Enter — выполнить
// выбранную, Tab — дописать её в строку, Esc — закрыть список (строка остаётся), щелчок — выполнить. Строка-команда
// («/уборка», «/Уборка », «/e,jhrf» в английской раскладке) на сервер не уходит: известная — выполняется, незнакомая
// остаётся в строке, а список говорит «Нет такой команды»; ту, что сейчас нельзя (why), — тоже, с «ой» и фразой почему. Командой считается только одно слово после «/»: «/ привет» и
// «/уборка сейчас» — обычные сообщения. Свёрнутая карточка (#miniInput) понимает те же команды по Enter, без списка.
// Новая команда (и новый режим виджета) — одна строка в CMDS; на «Возможностях» — строка в разделе «Режимы» (web/src/features.ts).
// Файл грузится после uborka.js: всё, что он зовёт, объявлено раньше; chat.js и widget.js зовут его через крючки cmdLike и cmdTry
// из state.js (их значения ставятся здесь). Тест: desktop/test/widget-commands.test.cjs.

/** Команды: name — без «/», строчными; alias — другие имена; why — почему сейчас нельзя (строка) или "" (можно; нет why — можно
 *  всегда); run — что сделать (строку уже очистили). Нельзя — строка остаётся, «ой» и короткая фраза (как в ubCanOpen). */
const CMDS = [
  { id: "uborka", name: "уборка", alias: ["разобрать"], hint: "Уборка списка: давние задачи по одной", run: () => ubOpen("cmd"),
    why: () => (ubCanOpen() ? "" : !data ? "Список ещё загружается — попробуйте через пару секунд." : "Сначала закройте открытую панель — потом уборка.") },
  { id: "trash", name: "корзина", alias: [], hint: "Корзина: удалённое за 14 дней", run: () => maid.openSection("/trash") },
  { id: "settings", name: "настройки", alias: [], hint: "Настройки виджета", run: () => maid.openSection("/widget") },
];

// --- правила без DOM (наружу — только они и CMDS: их проверяет тест; остальное — в блоке ниже) ---
/** Слово команды из строки: «/уборка » → «уборка», «/» → «»; не команда (нет «/» в начале, пробел внутри, «//») — null. */
function cmdWord(text) {
  const m = /^\/([^\s/]*)$/.exec(String(text ?? "").trim());
  return m ? m[1] : null;
}
/** Слово и его имена в одном виде: строчные, «ё» = «е»; слово ещё и как в русской раскладке («e,jhrf» → «уборка»). */
function cmdForms(q, c = null) {
  const norm = (s) => String(s).toLowerCase().replace(/ё/g, "е");
  return c ? [c.name, ...c.alias].map(norm) : [...new Set([norm(q), norm(layoutConvert(q))])];
}
/** Команды под набранное слово: имя или другое имя начинается с него; пустое — все. */
function cmdFind(q) {
  const f = cmdForms(q);
  return CMDS.filter((c) => cmdForms("", c).some((n) => f.some((x) => n.startsWith(x))));
}
/** Команда, чьё имя совпало целиком, или null. */
function cmdExact(q) {
  const f = cmdForms(q);
  return CMDS.find((c) => cmdForms("", c).some((n) => f.includes(n))) ?? null;
}

// --- список над строкой (закрытый блок: наружу только крючки cmdTry и cmdLike из state.js) ---
{
  let cmdShown = []; // команды в списке сейчас
  let cmdAct = 0; // выбранная
  let cmdOff = false; // Esc закрыл список — до следующей правки строки
  const cmdBox = $("#chatCmds");
  /** Показать список, если в строке (она в фокусе) команда и над ней ничего другого (картинки, запись голоса); иначе убрать. */
  const cmdSync = () => {
    const q = cmdWord(chatInput.value);
    const want = q !== null && !cmdOff && document.activeElement === chatInput && !pictures.length && !Voice.on && !collapsed && !ubOn();
    if (!want) return cmdHide();
    const list = cmdFind(q);
    const same = list.length === cmdShown.length && list.every((c, i) => c === cmdShown[i]) && !cmdBox.classList.contains("hidden");
    if (!same) cmdAct = 0;
    cmdShown = list;
    cmdAct = Math.min(cmdAct, Math.max(0, list.length - 1));
    cmdBox.replaceChildren(...(list.length ? list.map((c, i) => {
      const o = document.createElement("div");
      o.className = `cmd${i === cmdAct ? " on" : ""}`;
      o.id = `cmd-${c.id}`;
      o.setAttribute("role", "option");
      o.setAttribute("aria-selected", String(i === cmdAct));
      o.dataset.cmd = c.id;
      const b = document.createElement("b");
      b.textContent = `/${c.name}`;
      const s = document.createElement("span");
      s.textContent = c.hint;
      o.append(b, s);
      return o;
    }) : [cmdNone()]));
    cmdBox.classList.remove("hidden");
    if (list.length) chatInput.setAttribute("aria-activedescendant", `cmd-${list[cmdAct].id}`);
    else chatInput.removeAttribute("aria-activedescendant");
  };
  /** «Нет такой команды» — неактивный пункт списка (программа чтения экрана его прочтёт). */
  const cmdNone = () => {
    const o = Object.assign(document.createElement("div"), { className: "cmd none", textContent: "Нет такой команды" });
    o.setAttribute("role", "option");
    o.setAttribute("aria-disabled", "true");
    return o;
  };
  const cmdHide = () => {
    cmdShown = [];
    cmdBox.classList.add("hidden");
    cmdBox.replaceChildren();
    chatInput.removeAttribute("aria-activedescendant");
  };
  /** Можно ли выполнить сейчас: спящую Рину команда будит (Enter, пойманный здесь, до nap.js не доходит); нельзя — фраза, false. */
  const cmdCan = (c) => {
    if (napping) wakeUp();
    const why = c.why?.() ?? "";
    if (why) say(why, { ms: 5000, stay: collapsed });
    return !why;
  };
  /** Выполнить команду из строки чата: строка очищается, список уходит; нельзя — строка остаётся, «ой». */
  const cmdRun = (c) => {
    if (!cmdCan(c)) return void play("oops");
    chatInput.value = "";
    fitChat();
    cmdHide();
    syncSend();
    c.run();
  };
  /** Строка — команда: известная выполняется ("run", список уходит), незнакомая или та, что сейчас нельзя, не отправляется
   *  ("bad": строка остаётся, звонящий играет «ой»); не команда — "". */
  cmdTry = (text) => {
    const q = cmdWord(text);
    if (q === null) return "";
    const c = cmdExact(q);
    if (!c || !cmdCan(c)) return "bad";
    cmdHide();
    c.run();
    return "run";
  };
  cmdLike = (text) => cmdWord(text) !== null;

  chatInput.setAttribute("aria-controls", "chatCmds");
  chatInput.setAttribute("aria-autocomplete", "list");
  // Ловим раньше chat.js (у него Enter отправляет, Esc убирает картинку или уводит фокус): захват на форме срабатывает до строки.
  $("#chat").addEventListener("keydown", (e) => {
    if (e.target !== chatInput || cmdBox.classList.contains("hidden") || e.isComposing) return;
    const n = cmdShown.length;
    let k = "";
    if (e.key === "ArrowDown" || e.key === "ArrowUp") k = "move";
    else if (e.key === "Escape") k = "esc";
    // Tab дописывает команду, только пока она не дописана: дописанная — Tab уводит фокус дальше, как обычно.
    else if (e.key === "Tab" && !e.shiftKey && n && chatInput.value.trim() !== `/${cmdShown[cmdAct].name}`) k = "tab";
    else if (e.key === "Enter" && !e.shiftKey && n) k = "run";
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    if (k === "esc") { cmdOff = true; return cmdHide(); }
    if (k === "run") return cmdRun(cmdShown[cmdAct]);
    if (k === "tab") {
      chatInput.value = `/${cmdShown[cmdAct].name}`;
      chatInput.setSelectionRange(chatInput.value.length, chatInput.value.length);
      fitChat();
      syncSend();
      return cmdSync();
    }
    if (n) {
      cmdAct = (cmdAct + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
      cmdSync();
    }
  }, true);
  // mousedown не уводит фокус из строки (иначе blur уберёт список раньше щелчка).
  cmdBox.addEventListener("mousedown", (e) => e.preventDefault());
  cmdBox.addEventListener("click", (e) => {
    const o = e.target.closest("[data-cmd]");
    const c = o && CMDS.find((x) => x.id === o.dataset.cmd);
    if (!c) return;
    e.preventDefault();
    e.stopPropagation();
    cmdRun(c);
  });
  chatInput.addEventListener("input", () => { cmdOff = false; cmdSync(); });
  chatInput.addEventListener("focus", () => { cmdOff = false; cmdSync(); });
  chatInput.addEventListener("blur", () => setTimeout(cmdSync, 120));
}
