import assert from "node:assert/strict";
import { test } from "node:test";
import { GROUP_ICONS } from "../src/groupicons.ts";
import { groupAffinity, lookForGroup, topicOf } from "../src/grouptopics.ts";

test("Дела одной темы узнаются по разным формулировкам, с учётом склонения", () => {
  for (const [topic, tasks] of [
    ["Новый год", ["Купить гирлянду", "Поставить ЁЛКУ!", "План к Новому году"]],
    ["Здоровье", ["Записаться к стоматологу", "Сдать анализы", "Записаться на УЗИ"]],
    ["Дела по дому", ["Помыть батареи", "Вынести мусор", "Пропылесосить"]],
    ["Тренировки", ["Пойти в спортзал", "Сходить на тренировку", "Выйти на пробежку"]],
    ["Steam", ["Обновить Steam-страницу", "Опубликовать игру в Стиме"]],
    ["Книги", ["Вернуть книгу", "Выбрать пару книг", "Заехать в библиотеку"]],
    ["Подарки", ["Выбрать подарок", "Сходить за подарками"]],
  ] as const) {
    for (const task of tasks) {
      assert.equal(topicOf(task), topic, task);
      assert.ok(groupAffinity(task, topic), task);
    }
  }
});

test("Совпадение по смыслу учитывает полное имя группы", () => {
  assert.ok(groupAffinity("План тренировки", "Спорт"));
  assert.ok(groupAffinity("Обновить страницу steam", " Steam   Приложения "));
  assert.ok(groupAffinity("Сдать экзамен", "Учеба"));
  assert.ok(groupAffinity("Сделать пост для «Boobasuki»", "BOOBASUKI"));
  assert.ok(groupAffinity("Доработать проект «Белый шум»", "Белый шум"));
  assert.equal(groupAffinity("Купить подарок сестре", "Подарки маме"), false);
  assert.equal(groupAffinity("Проверить Whiteboard", "White"), false);
  assert.equal(groupAffinity("Купить гирлянду", "Купить"), false);
  assert.equal(groupAffinity("Задание без группы", "Без группы"), false);
  assert.equal(groupAffinity("Сходить в офис", ""), false);
});

test("Общие слова, похожие части слов и неоднозначные темы не задают группу", () => {
  for (const task of ["", "Купить чай", "Вернуться домой", "Позвонить", "Стимулировать продажи",
    "Анализ отчёта", "Новый годовой контракт", "Выйти на работу", "Книга для врача", "Подарок к Новому году"]) {
    assert.equal(topicOf(task), null, task);
  }
  assert.equal(groupAffinity("Книга для врача", "Книги"), false);
  assert.equal(groupAffinity("Книга для врача", "Здоровье"), false);
  assert.equal(groupAffinity("Купить чай", "Покупки"), false);
});

test("Оформление из палитры задач, для неизвестной темы остаётся серая папка", () => {
  assert.deepEqual(lookForGroup("Здоровье"), { icon: "heart", color: 2 });
  assert.deepEqual(lookForGroup("Новый год"), { icon: "gift", color: 4 });
  assert.deepEqual(lookForGroup("Проект 123"), { icon: "folder", color: 0 });
  const icons = new Set();
  for (const label of ["Без группы", "Хобби", "Здоровье", "Дом", "Новый год", "Работа", "Чтение", "Steam",
    "Спорт", "Сад", "Отдых", "Сон", "Музыка", "Творчество", "Покупки", "Разработка"]) {
    const { icon, color } = lookForGroup(label);
    assert.ok(Number.isInteger(color) && color >= 0 && color <= 5, label);
    icons.add(icon);
  }
  assert.deepEqual(icons, new Set(GROUP_ICONS));
});
