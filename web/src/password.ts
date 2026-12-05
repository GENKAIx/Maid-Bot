// Вход и пароль на сайте (ревью Б-08, Б-09, 04.12.2026): проверка формы «Сменить пароль» в «Настройках → Вход и устройства» и
// имена входов. Без React; проверка — web/test/password.test.ts. Сервер: POST /api/password (server/src/api/auth.ts), те же пределы —
// server/src/auth.ts (PASSWORD_MIN, PASSWORD_MAX).

import { plural } from "./habitpanel";

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;

export interface PasswordForm { old: string; next: string; again: string }
export const blankPassword = (): PasswordForm => ({ old: "", next: "", again: "" });

/** Что мешает отправить форму (подпись под полями); null — можно. Пустые поля молчат, пока их не начали заполнять. */
export function passwordProblem(f: PasswordForm): string | null {
  if (!f.old || !f.next) return null;
  if (f.next.length < PASSWORD_MIN) return `Новый пароль короче ${PASSWORD_MIN} знаков.`;
  if (f.next.length > PASSWORD_MAX) return `Новый пароль длиннее ${PASSWORD_MAX} знаков.`;
  if (f.next.normalize("NFKC") === f.old.normalize("NFKC")) return "Новый пароль такой же, как старый.";
  if (f.again && f.again !== f.next) return "Пароли не совпадают.";
  return null;
}
/** Можно ли нажать «Сменить пароль». */
export const passwordReady = (f: PasswordForm) => Boolean(f.old && f.next && f.again === f.next) && !passwordProblem(f);

/** Итог смены: сколько входов закрыто (ответ сервера closed). */
export function passwordDoneText(closed: number): string {
  if (!closed) return "Пароль изменён. Других входов не было.";
  return `Пароль изменён. Закрыто: ${closed} ${plural(closed, "вход", "входа", "входов")}, здесь вход остался.`;
}

/** Метка входа по ключу из /token в боте (server/src/auth.ts TOKEN_LABEL). */
export const TOKEN_LABEL = "telegram /token";
/** Как назвать вход в списке устройств: ключ /token — словами, остальное — как пришло. */
export const sessionName = (label: string) => (label === TOKEN_LABEL ? "Виджет на айфоне (ключ из /token)" : label || "устройство");
