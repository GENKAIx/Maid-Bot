// Настройки виджета (К-03, вынесено из widget.js как есть): cfg из main.js (loadCfg, applyCfg), метка тестового
// аккаунта, кнопки шапки (полная версия, свернуть). Грузится перед widget.js.

// --- настройки виджета ---
function applyCfg() {
  const st = $("#stage");
  st.classList.remove("side-left", "side-right");
  st.classList.add(`side-${cfg.side}`);
  st.classList.toggle("no-maid", cfg.side === "none");
  const w = MAID_W[cfg.size] ?? MAID_W.m;
  st.style.setProperty("--maid-w", `${w}px`);
  // За панелью прячется только низ корсета — фигурка почти целиком над краем.
  st.style.setProperty("--peek", `${Math.round(w * 0.13)}px`);
  $("#w").style.opacity = $("#mini").style.opacity = String(cfg.opacity);
  $("#next").classList.toggle("hidden", !cfg.sections.next);
  const [accent, done] = ACCENTS[cfg.accent] ?? ACCENTS.violet;
  st.style.setProperty("--accent", accent);
  st.style.setProperty("--accent-2", done);
  for (const id of ["#pins", "#next", "#body"]) $(id).style.zoom = String(TEXT_ZOOM[cfg.textSize] ?? 1);
  xpApplyCfg();
  sfxApply(); // громкость — сразу, без перезапуска
}
async function loadCfg() {
  const s = await maid.settings();
  const w = s.widget ?? {};
  cfg = { opacity: w.opacity ?? 0.92, side: w.side === "center" ? "right" : w.side ?? "right", size: w.size ?? "m", sections: { ...cfg.sections, ...w.sections }, clock: dialOff(w.plans ?? "list"), dateLead: w.dateLead ?? "1", doneTasks: w.doneTasks === "hide" ? "hide" : "keep", laterTasks: w.laterTasks === "show" ? "show" : "hide", proposalWait: secs(w.proposalWait, 12), clashWait: secs(w.clashWait, 10), mute: Boolean(w.mute), typing: ["quiet", "off"].includes(w.typing) ? w.typing : "sound", typeSpeed: ["slow", "fast"].includes(w.typeSpeed) ? w.typeSpeed : "normal", accent: ACCENTS[w.accent] ? w.accent : "violet", textSize: TEXT_ZOOM[w.textSize] ? w.textSize : "m", taskCount: Number.isInteger(w.taskCount) && w.taskCount >= 1 && w.taskCount <= 500 ? w.taskCount : 100, doneHabits: w.doneHabits === "hide" ? "hide" : "dim",
    napAfter: [0, 5, 15, 30, 60].includes(w.napAfter) ? w.napAfter : 15, napNight: w.napNight !== false, napRecap: w.napRecap !== false, napFold: w.napFold !== false,
    popSound: ["chime", "off"].includes(w.popSound) ? w.popSound : "bubble", xpBar: ["event", "off"].includes(w.xpBar) ? w.xpBar : "always",
    fx: ["quiet", "festive"].includes(w.fx) ? w.fx : "normal", volume: Number.isInteger(w.volume) && w.volume >= 0 && w.volume <= 150 ? w.volume : 50,
    weatherMorning: w.weatherMorning !== false, weatherChip: ["noon", "day"].includes(w.weatherChip) ? w.weatherChip : "off" }; // «plans» — с тех пор, как появился список (старое «clock» не переносим: по умолчанию теперь список)
  if (w.bedtime !== undefined || w.morning !== undefined) oldSleep = { bed: w.bedtime, wake: w.morning };
  // «Звуки выключены» раньше жили в localStorage виджета — переносим в настройки один раз.
  if (w.mute === undefined && localStorage.getItem("maid.mute")) {
    cfg.mute = true;
    maid.saveSettings({ widget: { mute: true } });
  }
  localStorage.removeItem("maid.mute");
  applyCfg();
  testMarkShow(s);
}
// Тестовый аккаунт (main.js settings:enter-test, 27.11.2026): метка «ТЕСТ» в шапке и на свёрнутой карточке, чтобы не перепутать
// аккаунты; щелчок по ней — вернуться в свой аккаунт (settings:switch-back: тестовый ключ закрывается, свой встаёт на место).
function testMarkShow(s) {
  const id = Number.isInteger(s?.testId) ? s.testId : null;
  const tip = id ? `Тестовый аккаунт #${id} · щелчок — ${s.hasHome ? "вернуться в свой аккаунт" : "выйти из тестового (свой ключ не отложен — войдёте своим логином)"}` : "";
  for (const el of [$("#testMark"), $("#miniTest")]) {
    el.classList.toggle("hidden", !id);
    el.title = tip;
    el.setAttribute("aria-label", tip || "Тестовый аккаунт");
  }
  // Кнопка «Вернуться в свой аккаунт» в форме входа (bindRelogin) — только пока есть куда: после возврата (или свой устарел) её нет.
  if (!(id && s?.hasHome)) $("#rlBack")?.remove();
}
async function testGo(btn) {
  for (const el of [$("#testMark"), $("#miniTest"), btn]) if (el) el.disabled = true;
  try {
    const s = await maid.switchBack();
    testMarkShow(s); // метка и кнопка возврата в форме входа — по новому состоянию сразу, не дожидаясь loadCfg
    loadFail = "";
    say(s?.loginStale ? "Ваш вход устарел — войдите своим логином и паролем." : "Вернулась в ваш аккаунт.", { ms: 5000 });
  } catch (err) {
    say(String(err?.message ?? err).replace(/^Error invoking remote method '[^']*': (Error: )?/, ""), { ms: 7000 });
  } finally {
    for (const el of [$("#testMark"), $("#miniTest"), btn]) if (el) el.disabled = false;
    btn?.blur();
  }
}
for (const el of [$("#testMark"), $("#miniTest")]) el.addEventListener("click", (e) => { e.stopPropagation(); void testGo(el); });
// Секунды до самонажатия кнопки (настройки виджета): число 3…60, иначе — по умолчанию.
function secs(v, d) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 3 && n <= 60 ? n : d;
}
// Настройки поменяли в разделе «Виджет» полной версии — перечитать и перерисовать.
maid.on("prefs", async () => {
  const was = { clock: cfg.clock, dateLead: cfg.dateLead };
  await loadCfg();
  render();
  if (cfg.clock !== was.clock) hideClock();
  else if (cfg.dateLead !== was.dateLead) planClockDraw();
});

// Кнопка в шапке — полная версия приложения; правым щелчком — сразу её раздел «Виджет» (настройки виджета).
$("#gear").addEventListener("click", (e) => {
  e.stopPropagation();
  maid.openMain();
});
$("#gear").addEventListener("contextmenu", (e) => {
  e.preventDefault();
  e.stopPropagation();
  maid.openSection("/widget");
});

// Свернуть в шапке: панель сворачивается в карточку (как двойной щелчок по горничной).
$("#foldBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  maid.track?.("widget.fold");
  autoOpened = false;
  foldAnimated(true);
});
