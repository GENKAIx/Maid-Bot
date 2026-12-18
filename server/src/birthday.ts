import type { Message, Store, User } from "./db.ts";
import { profileInfo } from "./profile.ts";
import { humanDay, isDayKey } from "./time.ts";

type BirthdayOwner = "user" | "rina";

/** Только самостоятельный вопрос о себе или Рине. Дата другого человека, запись дела
 *  и фраза с несколькими просьбами остаются обычному разбору. */
export function birthdayQuestion(text: string): BirthdayOwner | null {
  const words = text.toLowerCase().replace(/ё/g, "е")
    .replace(/[\s,.!?…:;—–-]+/g, " ").trim()
    .replace(/^(?:привет |слушай )?(?:рина |риночка )?(?:а )?/, "")
    .replace(/(?: рина| пожалуйста| 🎂)$/, "")
    .replace(/(^| )д р(?= |$)/g, "$1др")
    .replace(/ будет(?= |$)/, "")
    .replace(/^(у меня|у тебя|у вас|у рины|я|ты) (когда|какого числа) /, "$2 $1 ")
    .replace(/день (?:рождения|рождение|рожденья|рожденье)|днюха|днюху|дат[ау] рождения/g, "др")
    .replace(/дат[ау] (моего|твоего) рождения/g, "$1 др");
  const subject = words
    .replace(/^(?:(?:ты |вы )?(?:помнишь|помните|знаешь|знаете|забыла|не забыла)(?: ли)?(?: ты| вы)? |(?:можешь |можете )?(?:сказать|напомнить|подсказать) |(?:скажи|напомни|подскажи|назови)(?: мне)? )/, "")
    .replace(/^пожалуйста /, "")
    .replace(/^(?:когда|какого числа|какая|какое|какой|в какой день) /, "")
    .replace(/ (?:когда|какого числа|помнишь|знаешь)$/, "");
  if (subject === words && !text.includes("?")) return null;
  if (/^(?:(?:у меня|мой|мое|моя|мою|моего) др|др у меня|я родил(?:ся|ась))$/.test(subject)) return "user";
  if (/^(?:(?:у тебя|у вас|у рины|твой|твое|твоя|твою|твоего|ваш|ваше) др|др (?:у тебя|у вас|у рины|рины)|ты родилась|вы родились)$/.test(subject)) return "rina";
  return null;
}

/** Короткое «а у меня?» имеет смысл только сразу после прямого вопроса о дне рождения. */
export function birthdayFollowUp(text: string): BirthdayOwner | null {
  const m = /^а\s+(у меня|мой|моё|мое|у тебя|твой|твоё|твое)\s*[?!.]*$/i.exec(text.trim());
  if (!m) return null;
  return /^(у меня|мо)/i.test(m[1]) ? "user" : "rina";
}

/** Учитываем и старые ответы модели. Повтор обычной записи сохраняет её исходный результат. */
export function answeredBirthday(m: Message): BirthdayOwner | null {
  if (m.state !== "done") return null;
  if (m.route === "birthday") return birthdayQuestion(m.text) ?? birthdayFollowUp(m.text);
  return ["chat", "talk", "answer"].includes(m.route ?? "") ? birthdayQuestion(m.text) : null;
}

/** Дату из «О вас» видит только сам человек. Её нет ни в промпте, ни в сохранённой реплике. */
export async function birthdayReply(store: Store, u: User, owner: BirthdayOwner, today: string): Promise<string> {
  if (owner === "rina") {
    // У Рины в карточке есть возраст, но нет дня рождения.
    switch (u.persona) {
      case "kind": return "Пока это мой маленький секрет. Но на чай с тортом я тебя обязательно позову!";
      case "sassy": return "Ага, так я и выдала свой секрет. Сначала покажи торт!";
      case "chill": return "Пусть пока будет секретом. А чай с тортом можно и сегодня.";
      default: return "Свой день рождения я держу в секрете. А вот чай с бергамотом приму в любой день.";
    }
  }
  const { birthday } = await profileInfo(store, u.id);
  if (!isDayKey(birthday) || birthday < "1900-01-01" || birthday > today) {
    return "Я пока не знаю дату. Её можно указать в разделе «Рина → Персонализация → О вас».";
  }
  const day = humanDay(birthday).split(",")[0];
  return `У ${u.persona === "strict" ? "вас" : "тебя"} день рождения ${day}.`;
}
