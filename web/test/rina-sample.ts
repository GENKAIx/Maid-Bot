import { ALBUM_CARDS } from "../src/album.ts";
import type { RinaDefaults } from "../src/rina.ts";

// Образец набора Рины для тестов редактора (rina.test.ts, admin-rina.test.ts) в формате desktop/renderer/rina-default.js:
// пять событий трёх видов (react — цепочка и с шансом, base, bubble, fixed sec), два набора фраз, все позы альбома, 5 звуков.
export function sample(): RinaDefaults {
  return {
    v: 1,
    events: {
      task_done: { on: true, steps: [{ pics: [{ name: "surprised", chance: 1 }], sec: 1.3 }, { pics: [{ name: "happy", chance: 1 }], sec: 4.5 }], sound: "auto" },
      sleep: { on: true, steps: [{ pics: [{ name: "sleep", chance: 1 }, { name: "snooze", chance: 1 }], sec: 6 }], sound: "auto" },
      reply_hi: { on: true, steps: [{ pics: [{ name: "hello", chance: 1 }], sec: 6 }], sound: "auto" },
      bg_tea: { on: true, steps: [{ pics: [{ name: "tea", chance: 1 }], sec: 6 }], sound: "file:pop", chance: 0.1 },
      forget: { on: true, steps: [{ pics: [{ name: "forget", chance: 1 }], sec: 3.2 }], sound: "none" },
    },
    phrases: {
      poke: [{ m: "gasp", t: "[ой]Ой[/]!" }, { m: "happy", t: "Привет-привет!" }, { m: "tea", t: "Доброе утро! Чаю?", h: [5, 11] }],
      eveningLeft: [{ t: "Осталось {n} — справимся", day: "bad" }],
    },
    meta: {
      groups: [{ id: "base", title: "Основа" }, { id: "tasks", title: "Задачи" }, { id: "bg", title: "Сама по себе" }, { id: "reply", title: "Ответ в чате" }],
      events: {
        task_done: { group: "tasks", title: "Задача выполнена", where: "отметили задачу", src: "widget.js: doneMood", kind: "react" },
        sleep: { group: "base", title: "Спит", where: "ночью, когда тихо", src: "widget.js: baseMood", kind: "base" },
        reply_hi: { group: "reply", title: "Ответ: привет", where: "облачко ответа", src: "widget.js: say", kind: "bubble" },
        bg_tea: { group: "bg", title: "Пьёт чай", where: "утром сама по себе", src: "fun.js", kind: "react", chance: true },
        forget: { group: "tasks", title: "Забыла", where: "задача без срока", src: "widget.js", kind: "react", fixed: ["sec"] },
      },
      phrases: {
        poke: { title: "Тычок по голове", where: "щелчок по Рине", vars: [] },
        eveningLeft: { title: "Вечер: что осталось", where: "вечером", vars: ["n"] },
      },
      poses: ALBUM_CARDS.map((c) => c.id),
      sounds: ["ding", "hey", "oops", "pop", "send"],
    },
  };
}
