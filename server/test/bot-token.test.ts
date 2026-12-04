import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { tokenText } from "../src/password.ts";

// Команда /token в боте (bot.ts), 19.11.2026: подсказка и ответ звали ключ «для приложения на ПК», а поля «Ключ» в программе
// на ПК нет давно — там вход логином и паролем. Ключ из /token нужен виджету на айфоне (iphone/Горничная-виджет.js, Scriptable).
// С 04.12.2026 (ревью Б-08) текст ответа — password.ts tokenText: ключ один, сообщение бот убирает через сутки.

const bot = readFileSync(new URL("../src/bot.ts", import.meta.url), "utf8");

test("/token — ключ для виджета на айфоне, а не для программы на ПК", () => {
  const help = bot.match(/\/token — [^"\\]*/)?.[0] ?? "";
  assert.ok(help, "в подсказке команд нет /token");
  assert.doesNotMatch(help, /ПК/, `подсказка: ${help}`);
  assert.match(help, /айфон/, `подсказка: ${help}`);
  assert.match(bot, /bot\.command\("token"[^]*?ctx\.reply\(tokenText\(/, "ответ на /token — tokenText");
  for (const persona of ["strict", "kind", "sassy", "chill"]) {
    for (const closed of [0, 1]) {
      const reply = tokenText({ persona }, "KEY", closed);
      assert.doesNotMatch(reply, /ПК/, `ответ: ${reply}`);
      assert.match(reply, /айфон/, `ответ: ${reply}`);
      assert.match(reply, /<code>KEY<\/code>/);
      assert.match(reply, /удалю через сутки/);
      assert.match(reply, persona === "strict" ? /показывайте/ : /показывай\)/, `обращение по характеру: ${reply}`);
      assert.doesNotMatch(reply, / — /, `без тире-вставок: ${reply}`);
    }
  }
});
