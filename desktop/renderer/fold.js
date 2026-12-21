// Сворачивание виджета и место облачка (К-03, вынесено из widget.js как есть): setCollapsed и анимация сворачивания
// (foldAnimated, dust), облачко над горничной или сбоку (placeBubble, fitBubble), подъём над панелью задач (syncLift,
// sendFold, «down» из main.js). Грузится перед widget.js.

function setCollapsed(on) {
  collapsed = on;
  if (on) wxFxStop(); // свёрнут — без сцены погоды (weather.js)
  if (!on && !autoOpened) seeMini(); // развернул сам (не горничная для сообщения) — свечение карточки замечено
  hideClock(); // свёрнутый вид — без панели планов; разворот — выдвижная панель уходит, а не превращается в обычную
  lpOnFold(); // и режим левой панели (leftpanel.js) — кроме разворота щелчком по его ящику
  ubOnFold(on); // свернули — уборка списка закрывается молча (uborka.js)
  // История чата закрывается со сворачиванием: развернули — снова список задач, а не старая история.
  if (on && !$("#chatHist").classList.contains("hidden")) toggleHistory(false);
  $("#w").classList.toggle("hidden", on);
  $("#stage").classList.toggle("folded", on);
  if (Voice.on) placeMicBar();
  if (on) fitMiniSub(); // карточку только что показали — теперь строку есть чем мерить
  // Строка чата спряталась вместе с панелью — фокус из неё убрать сразу. Иначе он оставался в невидимой строке, и первый же щелчок
  // по облачку (✕, «Отменить») уводил его: blur → focusInput(false) → окно становилось сквозным посреди щелчка, и щелчок пропадал.
  if (on && $("#w").contains(document.activeElement)) {
    document.activeElement.blur();
    maid.focusInput(false);
  }
  // Недописанное сообщение переходит в строку, которая теперь видна (раньше у карточки и панели были две отдельные строки,
  // и текст из свёрнутой пропадал при разворачивании). Развернули сами — курсор сразу в чате, в конце текста.
  const typing = document.activeElement === $("#miniInput");
  const d = moveDraft(on, chatInput.value, $("#miniInput").value);
  $("#miniInput").value = d.mini;
  if (chatInput.value !== d.chat) { chatInput.value = d.chat; fitChat(); syncSend(); }
  if (!on && !Voice.on && d.chat.trim() && (typing || !autoOpened)) {
    maid.focusInput(true);
    chatInput.focus();
    chatInput.setSelectionRange(d.chat.length, d.chat.length);
  }
  syncLift();
  sendFold();
  // Запоминается свёрнутость, выбранная вами: панель, развёрнутая сама ради сообщения (autoOpened), после перезапуска снова свёрнута.
  if (!autoOpened) saveFold();
}
// Черновик при сворачивании (toMini) и разворачивании. В карточке строка одна — переносы там пробелами; если в карточке текст
// не трогали, в панели остаются исходные переносы. Скрытая строка карточки после разворота пустая — второго черновика нет.
function moveDraft(toMini, chat, mini) {
  const flat = chat.replace(/\s*\n\s*/g, " ");
  return toMini ? { chat, mini: flat } : { chat: mini === flat ? chat : mini, mini: "" };
}
function saveFold() {
  try { localStorage.setItem("maid.collapsed", collapsed ? "1" : ""); } catch {}
}

// Режим «вниз» (решает main, когда свёрнутую карточку отпустили у верха экрана): карточка стоит на месте верха панели (--lift над низом
// окна), панель и выдвижные «Планы на день» раскрываются вниз, облачко — слева от карточки. Пока карточка переставляется внутри окна,
// а main сдвигает окно, виджет на кадр спрятан — на экране карточка не прыгает.
function syncLift() {
  const st = $("#stage");
  const h = $("#mini").offsetHeight || 68;
  st.style.setProperty("--lift", `${Math.max(0, Math.max(380, innerHeight - 380) - h)}px`);
  if (collapsed) sendFold();
  syncDrawer();
}
// Режим «вниз»: облачко — у головы, как обычно, если оно там целиком на экране; у самого верха экрана — слева от карточки
// (CSS .stage.folded.down:not(.bubble-up)). Меряется само облачко на месте у головы, с его настоящей высотой (до кадра отрисовки,
// так что не мигает). 23.11.2026: раньше место прикидывалось с запасом (облачко не меньше 120 px плюс 60% роста горничной),
// и даже короткое «…» уезжало влево от карточки, хотя у головы помещалось.
const BUBBLE_UP_GAP = 4; // столько от верха экрана облачку должно остаться
function placeBubble() {
  const st = $("#stage");
  const b = $("#bubble");
  // То же облачко сменило шаг (ряд «Позже», поле времени), окно не двигали — место не меняется: не прыгает от панели к голове.
  const keep = st.classList.contains("bubble-side") && bubbleSideY === screenY;
  st.classList.remove("bubble-side");
  bubbleSideY = screenY;
  if (!st.classList.contains("down")) {
    st.classList.remove("bubble-up");
    return void st.classList.toggle("bubble-side", bubbleCramped(keep));
  }
  st.classList.add("bubble-up");
  const drop = parseFloat(b.style.getPropertyValue("--drop")) || 0; // сдвиг fitBubble — не в счёт
  const top = screenY + b.getBoundingClientRect().top - drop - (screen.availTop ?? 0);
  st.classList.toggle("bubble-up", top >= BUBBLE_UP_GAP);
}
// Развёрнутый виджет у самого верха экрана: над панелью видна одна голова горничной, и облачку у головы остаётся полоска между
// верхом экрана и панелью (при размере «m» — 180 px, «s» — 146). Сверка 29.11.2026: длинная сводка в ней показывалась окошком
// в 5 строк из 11, а при «горничной слева» (облачко шириной 124 px) на втором шаге «Позже» текста не было вовсе — одни кнопки.
// Если облачко во весь рост в эту полоску не помещается, оно встаёт сбоку от панели, слева, и растёт вниз от её верха
// (CSS .stage.bubble-side) — как у свёрнутой карточки в режиме «вниз»: полная ширина, весь текст и кнопки. Меряется облачко на
// обычном месте у головы и без потолка высоты (--room); помещается — остаётся у головы. Свёрнутый вид и виджет без горничной — как было.
// Место выбирается на каждую новую реплику (say) и когда окно подвинули; пока то же облачко меняет шаги — остаётся, где встало (keep).
let bubbleSideY = null; // при каком положении окна место облачку выбрано (fitBubble перевыбирает, когда окно подвинули)
function bubbleCramped(keep = false) {
  const st = $("#stage");
  const b = $("#bubble");
  const gone = (screen.availTop ?? 0) - screenY; // столько верха окна за краем экрана
  if (gone <= 0 || st.classList.contains("folded") || b.classList.contains("hidden")) return false;
  const perch = $("#perch");
  const cs = getComputedStyle(perch);
  if (cs.clipPath === "none") return false;
  if (keep) return true;
  const room = b.style.getPropertyValue("--room");
  if (room) b.style.removeProperty("--room");
  const tall = b.offsetHeight;
  if (room) b.style.setProperty("--room", room);
  const line = perch.getBoundingClientRect().bottom + parseFloat(cs.marginBottom); // верх панели в окне
  return tall > line - gone - BUBBLE_UP_GAP;
}
// Окно у верха экрана: прозрачный верх окна разрешено уводить за край (main.js, widgetBounds), а с ним уходил и верх высокого
// облачка. Тогда облачко опускается ровно на ушедшее и возвращается, когда окно ниже. Ниже верха панели ему нельзя: ряд
// горничной там срезан (style.css, .perch clip-path) — 29.11.2026 длинная сводка у верха экрана уходила под срез, конец текста
// и кнопки пропадали. Опускается до верха панели (на отступ облачка, 70 px); не помещается и так — встаёт сбоку от панели
// (bubbleCramped), и там его потолок высоты (--room) — до низа окна. Где среза нет (режим «вниз», виджет без горничной) —
// опускается на всё ушедшее.
// Окно двигает main.js, событий о сдвиге здесь нет — проверка раз в 250 мс, пока облачко видно, и при смене его размера.
// Свёрнутый виджет с выдвинутыми «Планами на день»: облачко поднимается выше верха окна (окно на экране целиком) — тогда оно
// укорачивается сверху (--room, текст и карточки листаются), низ на месте.
function fitBubble() {
  const b = $("#bubble");
  const was = parseFloat(b.style.getPropertyValue("--drop")) || 0;
  const st = $("#stage");
  if (b.classList.contains("hidden")) {
    if (was) b.style.setProperty("--drop", "0px");
    st.classList.remove("bubble-side");
    return;
  }
  if (b._jolt?.playState === "running") return; // облачко трясётся (wordfxJolt) — замер был бы с поворотом; перемерит по окончании
  if (bubbleSideY !== screenY) placeBubble(); // окно подвинули (к верху экрана или от него) — место облачку выбирается заново
  if (st.classList.contains("bubble-side")) {
    // Сбоку от панели: не опускается, растёт вниз от верха панели — потолок высоты до низа окна.
    if (was) b.style.setProperty("--drop", "0px");
    const low = `${Math.max(120, Math.floor(innerHeight - b.getBoundingClientRect().top - 8))}px`;
    if (b.style.getPropertyValue("--room") !== low) b.style.setProperty("--room", low);
    const txt = $("#bubbleText");
    return void txt.classList.toggle("fxb", (txt.dataset.fx === "1" || txt.dataset.fits === "1") && b.offsetHeight < parseFloat(low) - 1);
  }
  const r = b.getBoundingClientRect();
  const top = screenY + r.top - was - (screen.availTop ?? 0);
  const perch = $("#perch");
  const cs = getComputedStyle(perch);
  // Сколько облачку можно опуститься: от его обычного низа до линии среза ряда горничной (верх панели).
  const maxDrop = cs.clipPath === "none" ? Infinity : Math.max(0, Math.floor(perch.getBoundingClientRect().bottom + parseFloat(cs.marginBottom) - (r.bottom - was)));
  const drop = Math.min(Math.max(0, Math.ceil(4 - top)), maxDrop);
  if (drop !== was) b.style.setProperty("--drop", `${drop}px`);
  // Потолок высоты не зависит от нынешней высоты облачка (иначе укороченное не вырастало бы обратно): от верха окна, а когда
  // верх окна ушёл за экран дальше, чем облачко может опуститься, — меньше на этот остаток.
  const gone = Math.max(0, (screen.availTop ?? 0) - screenY); // столько верха окна за краем экрана
  const lift = Number.isFinite(maxDrop) ? -Math.max(0, gone - maxDrop) : drop;
  const room = `${Math.max(120, Math.floor(r.bottom - was + lift - 4))}px`;
  if (b.style.getPropertyValue("--room") !== room) b.style.setProperty("--room", room);
  // Слова с характером и походка букв у текста, который помещается (say: data-fits): тексту снимают обрезку, только пока
  // облачко не упёрлось в потолок высоты (иначе текст должен листаться).
  const tx = $("#bubbleText");
  tx.classList.toggle("fxb", (tx.dataset.fx === "1" || tx.dataset.fits === "1") && b.offsetHeight < parseFloat(room) - 1);
}
setInterval(fitBubble, 250);
new ResizeObserver(fitBubble).observe($("#bubble"));
// Сколько горничная выглядывает над карточкой (или над панелью): main не пускает её голову за верх экрана.
function sendFold() {
  const m = $("#maid");
  const head = m.offsetHeight ? Math.max(0, Math.round(m.offsetHeight + parseFloat(getComputedStyle($("#perch")).marginBottom))) : 0;
  // Высота карточки — без строки вопроса, плюс место под неё и под тень снизу (76 px): при наведении это число не меняется.
  const ask = $("#mini .mini-ask");
  const h = ($("#mini").offsetHeight || 68) - (ask?.offsetHeight ? ask.offsetHeight + 10 : 0) + 76;
  maid.foldState(collapsed, h, head);
}
new ResizeObserver(() => syncLift()).observe($("#mini"));
new ResizeObserver(() => sendFold()).observe($("#maid"));
addEventListener("resize", syncLift);
maid.on("down", (on) => {
  const st = $("#stage");
  st.style.opacity = "0";
  $("#mini").style.transition = "none"; // карточка встаёт на новое место сразу, без съезда по margin-bottom
  st.classList.toggle("down", Boolean(on));
  syncLift();
  requestAnimationFrame(() => requestAnimationFrame(() => maid.downReady()));
});
maid.on("down-shown", () => requestAnimationFrame(() => {
  placeBubble();
  $("#stage").style.opacity = "";
  $("#mini").style.transition = "";
}));

// Свернуть/развернуть с анимацией. Свернуть: содержимое панели ссыпается вниз, панель сжимается в карточку с пружинкой,
// горничная едет вниз на её верхнем краю и выглядывает из-за карточки головой, из-за края — облачко пыли.
// Развернуть: панель вырастает из карточки с перелётом, горничная подскакивает с карточки и садится на край, строки въезжают по очереди.
let folding = null;
function foldAnimated(on) {
  if (on === collapsed) return;
  besideRun?.(); // свернули посреди выезда к главному окну — выезд останавливается, дальше обычная свёртка
  // Свернули — облачко закрывается (24.11.2026: оставалось висеть у карточки). Непрочитанное остаётся в значках.
  if (on && !$("#bubble").classList.contains("hidden")) hideBubble();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setCollapsed(on);
  folding?.();
  const from = on ? $("#w") : $("#mini");
  const r0 = from.getBoundingClientRect();
  const m0 = $("#maid").getBoundingClientRect();
  // Уходящая панель остаётся копией на своём месте, пока её не сменит новая.
  const stage = $("#stage");
  stage.classList.add("fold-anim"); // на время анимации: без CSS-переходов панелей и с обычной линией обрезки горничной
  const ghost = from.cloneNode(true);
  ghost.removeAttribute("id");
  ghost.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
  ghost.classList.remove("hidden");
  ghost.classList.add("fold-ghost");
  Object.assign(ghost.style, { left: `${r0.left}px`, top: `${r0.top}px`, width: `${r0.width}px`, height: `${r0.height}px`, margin: "0" });
  document.body.append(ghost);
  setCollapsed(on);
  const to = on ? $("#mini") : $("#w");
  const r1 = to.getBoundingClientRect();
  const m1 = $("#maid").getBoundingClientRect();
  const dy = m0.top - m1.top; // где горничная была относительно нового места
  const maidEl = $("#maid");
  const alpha = String(cfg.opacity); // панели прозрачны по настройке — анимация кончается на ней, а не на 1
  const anims = [];
  const run = (el, kf, opt) => {
    const a = el.animate(kf, opt);
    anims.push(a);
    return a;
  };
  maidEl.style.transformOrigin = "50% 100%";
  const down = stage.classList.contains("down"); // у верха экрана: верх панели на месте, она сжимается и растёт снизу
  if (on) {
    // Содержимое ссыпается вниз, сверху вниз по очереди (в режиме «вниз» — уходит вверх, к карточке).
    [...ghost.children].forEach((c, i) => run(c, [{ transform: "none", opacity: 1 }, { transform: `translateY(${down ? -18 : 26}px) scale(.96)`, opacity: 0 }],
      { duration: 220, delay: i * 28, easing: "cubic-bezier(.5, 0, .9, .4)", fill: "forwards" }));
    // Панель сжимается вниз в карточку: низ на месте, верх опускается с пружинкой.
    // Низ едет от низа панели к низу карточки (под ней место под строку вопроса).
    const h0 = r0.height, h1 = r1.height;
    const top = (hk) => `${down ? r0.top : r0.bottom + (r1.bottom - r0.bottom) * Math.min(1, (h0 - hk) / Math.max(1, h0 - h1)) - hk}px`;
    run(ghost, [
      { height: `${h0}px`, top: top(h0), borderRadius: "16px", offset: 0 },
      { height: `${h1 * 0.82}px`, top: top(h1 * 0.82), borderRadius: "22px", offset: 0.62 },
      { height: `${h1 * 1.07}px`, top: top(h1 * 1.07), offset: 0.8 },
      { height: `${h1}px`, top: top(h1), borderRadius: "22px", offset: 1 },
    ], { duration: 560, delay: 90, easing: "cubic-bezier(.45, 0, .2, 1)", fill: "forwards" });
    run(ghost, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, delay: 560, fill: "forwards" });
    run(to, [{ opacity: 0, transform: "scale(.97)" }, { opacity: alpha, transform: "scale(1.02)", offset: 0.6 }, { opacity: alpha, transform: "none" }],
      { duration: 280, delay: 520, easing: "ease-out", fill: "backwards" });
    // Горничная едет вниз на верхнем краю сжимающейся панели и остаётся над карточкой. Низ картинки срезается по краю панели:
    // сколько спрятано, плавно меняется от прежнего (у большой панели) до конечного (у карточки) — в конце срез совпадает
    // с обрезкой свёрнутого вида, и ничего не прыгает.
    const t = (hk) => (h0 - hk) / Math.max(1, h0 - h1);
    const hid0 = m0.bottom - r0.top, hid1 = m1.bottom - r1.top;
    const at = (hk) => ({ transform: `translateY(${dy * (1 - t(hk))}px)`, clipPath: `inset(-400px -400px ${hid0 + (hid1 - hid0) * t(hk)}px -400px)` });
    run(maidEl, [
      { ...at(h0), offset: 0 },
      { ...at(h1 * 0.82), offset: 0.62 },
      { ...at(h1 * 1.07), offset: 0.8 },
      { ...at(h1), offset: 1 },
    ], { duration: 560, delay: 90, easing: "cubic-bezier(.45, 0, .2, 1)", fill: "backwards" }).onfinish = () => {
      if (folding === stop) stage.classList.remove("fold-anim");
    };
    setTimeout(() => {
      if (folding !== stop) return;
      popTone(1, { vol: 0.07, soft: true });
      dust(m1.left + m1.width / 2, r1.top);
      const squash = [{ transform: "none" }, { transform: "translateY(3px) scale(1.01, .98)" }, { transform: "none" }];
      run(to, squash, { duration: 260, easing: "ease-out", composite: "add" });
      run(maidEl, [{ transform: "none" }, { transform: "translateY(3px)" }, { transform: "none" }], { duration: 260, easing: "ease-out" }); // горничная оседает вместе с карточкой
    }, 700);
    popTone(5, { vol: 0.05, soft: true });
  } else {
    // Карточка исчезает, панель вырастает из неё вверх с перелётом.
    run(ghost, [{ opacity: 1 }, { opacity: 0 }], { duration: 140, fill: "forwards" });
    // Панель вырастает из карточки: только transform и прозрачность (дёшево, без перерисовки размытого фона), один мягкий перелёт.
    const k = Math.min(1, r0.height / r1.height);
    to.style.transformOrigin = down ? "50% 0" : "50% 100%";
    run(to, [
      { transform: `translateY(${down ? 0 : r0.bottom - r1.bottom}px) scaleY(${k}) scaleX(.96)`, opacity: 0, offset: 0, easing: "cubic-bezier(.25, .8, .35, 1)" },
      { transform: "scaleY(1.015)", opacity: alpha, offset: 0.7, easing: "cubic-bezier(.4, 0, .4, 1)" },
      { transform: "none", opacity: alpha, offset: 1 },
    ], { duration: 520, delay: 60, fill: "backwards" });
    [...to.children].filter((c) => c.offsetParent).forEach((c, i) => run(c, [{ transform: "translateY(14px)", opacity: 0 }, { transform: "none", opacity: 1 }],
      { duration: 340, delay: 220 + i * 40, easing: "cubic-bezier(.2, .8, .3, 1)", fill: "backwards" }));
    // Горничная подскакивает с карточки вместе с растущей панелью, чуть взлетает и плавно садится на край — без пружинок в конце.
    run(maidEl, [
      { transform: `translateY(${dy}px)`, offset: 0 },
      { transform: `translateY(${dy}px)`, offset: 0.18, easing: "cubic-bezier(.2, .75, .35, 1)" },
      { transform: "translateY(-14px) scale(.98, 1.03)", offset: 0.62, easing: "cubic-bezier(.45, 0, .35, 1)" },
      { transform: "none", offset: 1 },
    ], { duration: 820, fill: "backwards" });
    setTimeout(() => {
      if (folding !== stop) return;
      popTone(6, { vol: 0.07, soft: true });
      dust(m1.left + m1.width / 2, r1.top);
    }, 820 * 0.3);
    setTimeout(() => folding === stop && popTone(9, { vol: 0.06, soft: true }), 820);
  }
  const stop = () => {
    anims.forEach((a) => a.cancel());
    maidEl.style.visibility = "";
    stage.classList.remove("fold-anim");
    to.style.transformOrigin = "";
    ghost.remove();
    if (folding === stop) folding = null;
  };
  folding = stop;
  setTimeout(() => folding === stop && stop(), 1100);
}
// Облачко пыли там, где горничная приземлилась.
function dust(x, y) {
  for (let i = 0; i < 9; i++) {
    const p = document.createElement("i");
    p.className = "fold-dust";
    Object.assign(p.style, { left: `${x}px`, top: `${y}px` });
    document.body.append(p);
    const side = i % 2 ? 1 : -1;
    const dx = side * (24 + Math.random() * 70);
    const s = 0.6 + Math.random() * 0.9;
    p.animate([
      { transform: `translate(-50%, -50%) scale(${s * 0.4})`, opacity: 0.85 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% - ${8 + Math.random() * 18}px)) scale(${s})`, opacity: 0 },
    ], { duration: 520 + Math.random() * 260, easing: "cubic-bezier(.2, .8, .4, 1)" }).onfinish = () => p.remove();
  }
}

