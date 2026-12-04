import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { blankPassword, passwordDoneText, passwordProblem, passwordReady, sessionName, TOKEN_LABEL } from "../src/password.ts";

// «Сменить пароль» в «Настройках → Вход и устройства» (ревью Б-09, 04.12.2026): проверка формы до отправки, итог, имена входов.

test("форма пароля: пустые поля молчат; короткий, тот же и несовпавший — причиной; готово только всё сразу", () => {
  const f = (old: string, next: string, again: string) => ({ old, next, again });
  assert.equal(passwordProblem(blankPassword()), null);
  assert.equal(passwordReady(blankPassword()), false);
  assert.equal(passwordProblem(f("old-pass", "", "")), null, "новый ещё не начали");
  assert.match(passwordProblem(f("old-pass", "short", ""))!, /короче 8 знаков/);
  assert.match(passwordProblem(f("old-pass-1", "old-pass-1", "old-pass-1"))!, /такой же, как старый/);
  assert.match(passwordProblem(f("old-pass", "new-pass-1", "new-pass-2"))!, /не совпадают/);
  assert.equal(passwordProblem(f("old-pass", "new-pass-1", "")), null, "второе поле ещё пустое — не ругаемся");
  assert.equal(passwordReady(f("old-pass", "new-pass-1", "")), false);
  assert.equal(passwordReady(f("old-pass", "new-pass-1", "new-pass-1")), true);
  assert.equal(passwordReady(f("", "new-pass-1", "new-pass-1")), false, "без старого — нельзя");
  assert.match(passwordProblem(f("old", "x".repeat(201), "x".repeat(201)))!, /длиннее 200 знаков/);
});

test("итог смены пароля и имя входа по ключу /token", () => {
  assert.equal(passwordDoneText(0), "Пароль изменён. Других входов не было.");
  assert.equal(passwordDoneText(1), "Пароль изменён. Закрыто: 1 вход, здесь вход остался.");
  assert.equal(passwordDoneText(3), "Пароль изменён. Закрыто: 3 входа, здесь вход остался.");
  assert.equal(passwordDoneText(11), "Пароль изменён. Закрыто: 11 входов, здесь вход остался.");
  assert.equal(sessionName(TOKEN_LABEL), "Виджет на айфоне (ключ из /token)");
  assert.equal(sessionName("web"), "web");
  assert.equal(sessionName(""), "устройство");
  // Та же метка, что у сервера.
  const auth = readFileSync(new URL("../../server/src/auth.ts", import.meta.url), "utf8");
  assert.ok(auth.includes(`export const TOKEN_LABEL = "${TOKEN_LABEL}"`));
  assert.match(auth, /export const PASSWORD_MIN = 8;/);
});

test("подсказка «Забыли пароль?» — на входе сайта и программы на ПК, в листе смены пароля; без тире-вставок", () => {
  for (const file of ["../src/screens/Login.tsx", "../src/screens/PasswordSheet.tsx", "../../desktop/renderer/app.js"]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    const line = /Забыли[^<\n]*\/password[^<\n]*/.exec(text)?.[0] ?? "";
    assert.ok(line, `${file}: нет подсказки`);
    assert.match(line, /горничной в Telegram \/password/);
    assert.doesNotMatch(line, / — /, `${file}: ${line}`);
  }
});
