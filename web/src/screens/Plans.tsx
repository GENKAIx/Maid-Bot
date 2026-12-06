import { Dates } from "./Dates";
import { WeekGrid } from "./WeekGrid";

// Планы: «Неделя» — шкала времени (screens/WeekGrid.tsx, решение 76, 06.12.2026), «Даты» (screens/Dates.tsx) — по адресу
// /plans/dates. Вкладки «Сегодня», «Неделя», «Привычки», «Даты» — в шапке раздела «Планы» (App.tsx, nav.ts hubs).

export function Plans({ tab, version, onChanged }: { tab?: string; version: number; onChanged: () => void }) {
  if (tab === "dates") return (
    <div className="screen">
      <h2 className="screen-title">Важные даты</h2>
      <Dates version={version} onChanged={onChanged} />
    </div>
  );
  return <WeekGrid version={version} onChanged={onChanged} />;
}
