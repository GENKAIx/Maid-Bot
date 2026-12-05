// Звуки виджета (К-03, вынесено из widget.js как есть): файлы pop/ding/send/oops/hey, play(), проверка громкости
// с сайта (soundTest). Грузится перед widget.js.

// --- звуки ---
const SOUNDS = {};
for (const n of ["pop", "ding", "send", "oops", "hey"]) {
  SOUNDS[n] = new Audio(`../assets/sounds/${n}.wav`);
  SOUNDS[n].volume = 0.45;
}
function play(name) {
  const a = SOUNDS[name];
  if (!a || cfg.mute) return;
  fileSoundAt = Date.now(); // звук эмоции рядом промолчит (moodsound.js)
  a.volume = Math.min(1, 0.45 * sfxLevel()); // громкость виджета (course.js sfxLevel); у файла выше 1 не бывает
  a.currentTime = 0;
  a.play().catch(() => {});
}
// [Тест] у «Громкости» на сайте (раздел «Виджет», main.js app:widget-sound-test → канал sound-test): по очереди звуки виджета
// на выбранной громкости. Каждый — своей функцией, как в жизни; облачко не показывается, данные не трогаются. Звуки выключены —
// молчит (сайт это уже сказал). Новое нажатие обрывает прежний круг и начинает сначала.
const SOUND_TEST_GAP = 850;
/** @type {[string, () => any][]} */
const SOUND_TEST = [
  ["облачко", () => bubbleTone(actx ??= new AudioContext(), sfxOut(), cfg.popSound === "chime" ? "chime" : "bubble")],
  ["печать", () => [0, 70, 140, 210].forEach((at) => setTimeout(() => !cfg.mute && typeBlip(640), at))], // «Печатает тихо» — промолчит, как в жизни
  ["отметка", () => popTone(4)],
  ["звоночек", () => play("ding")],
  ["«ой»", () => play("oops")],
  ["«Пора»", () => play("hey")],
  ["отправка", () => play("send")],
  ["радость Рины", () => MOOD_SOUNDS.happy(new MoodSynth(actx ??= new AudioContext(), sfxOut(), actx.currentTime + 0.01))],
  ["опыт", () => xpChime()],
];
let soundTestRun = 0;
function soundTest() {
  const run = ++soundTestRun;
  if (cfg.mute) return [];
  SOUND_TEST.forEach(([, make], i) => setTimeout(() => {
    if (run !== soundTestRun || cfg.mute) return;
    try { make(); } catch { /* нет звука — не беда */ }
  }, i * SOUND_TEST_GAP));
  return SOUND_TEST.map(([name]) => name);
}
