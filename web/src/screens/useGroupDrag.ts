import { type PointerEvent as ReactPointerEvent, useEffect, useRef } from "react";
import { beforeTask, reorderCards, withLoose } from "../taskgroups";
import type { EventRow, TaskGroup } from "../types";
import type { TaskItem } from "../tasksview";
import type { GroupControls } from "./TaskGroups";

type Source = { tasks: TaskItem[] } | { group: Pick<TaskGroup, "id" | "title"> } | { plan: EventRow };
type Drop = { kind: "move"; id: number; before: number | null } | { kind: "create"; tasks: TaskItem[] } | { kind: "order"; ids: number[] } | { kind: "plan"; id: number };

/** Сначала измеряем перемещение, затем захватываем указатель. До порога обычный щелчок редактирует задачу
 * или сворачивает группу. На сенсорном экране до удержания остаётся доступна обычная прокрутка. */
export function useGroupDrag(groups: TaskGroup[], lists: Map<number, TaskItem[]>, api: GroupControls) {
  const cancel = useRef<(() => void) | null>(null);
  const taken = useRef(false);
  useEffect(() => () => cancel.current?.(), [groups, lists]);

  function begin(e: ReactPointerEvent<HTMLElement>, source: Source) {
    if (!e.isPrimary || e.button !== 0 || api.busy || cancel.current || (e.target as Element).closest(".box, .tgroup-icon")) return;
    if ("tasks" in source && !source.tasks.length) return;
    const el = e.currentTarget, board = el.closest<HTMLElement>(".tk-all")!, scroller = board.closest<HTMLElement>(".content");
    const id = e.pointerId, startX = e.clientX, startY = e.clientY;
    let x = startX, y = startY, frame = 0, delay = 0;
    let target: HTMLElement | null = null, dest: Drop | null = null;
    const ghost = document.createElement("div");
    ghost.className = "tgroup-ghost";
    ghost.textContent = "group" in source ? source.group.title : "plan" in source ? source.plan.title
      : source.tasks.length > 1 ? `Задач · ${source.tasks.length}` : source.tasks[0].title;
    ghost.setAttribute("aria-hidden", "true");
    const touch = e.pointerType !== "mouse";
    const hint = (node: HTMLElement, cls: string, value: Drop) => {
      node.classList.add(cls);
      target = node;
      dest = value;
    };
    function clear() {
      target?.classList.remove("tg-target", "tg-before", "tg-after", "tg-pair");
      target = dest = null;
    }
    function locate() {
      clear();
      const hit = document.elementFromPoint(x, y);
      if (!hit || !board.contains(hit)) return;
      const create = hit.closest<HTMLElement>("[data-new-group]");
      if (create && "tasks" in source) return hint(create, "tg-target", { kind: "create", tasks: source.tasks });
      const column = hit.closest<HTMLElement>("[data-gid]");
      if (!column) return;
      const gid = Number(column.dataset.gid);
      if ("plan" in source) {
        if (gid !== source.plan.group_id) hint(column, "tg-target", { kind: "plan", id: gid });
        return;
      }
      if ("group" in source) {
        const order = reorderCards(withLoose(groups), source.group.id, gid);
        if (order) hint(column, order.after ? "tg-after" : "tg-before", { kind: "order", ids: order.ids });
        return;
      }
      const tasks = source.tasks, rows = lists.get(gid) ?? [];
      const row = hit.closest<HTMLElement>("[data-tid]");
      if (!row) return hint(column, "tg-target", { kind: "move", id: gid, before: null });
      const tid = Number(row.dataset.tid);
      if (tasks.some(t => t.id === tid)) return;
      const r = row.getBoundingClientRect(), fraction = (y - r.top) / r.height;
      const other = rows.find(t => t.id === tid);
      if (!gid && other?.status === "open" && tasks.every(t => !t.group_id) && fraction >= .28 && fraction <= .72) {
        const ids = new Set(tasks.map(t => t.id));
        return hint(row, "tg-pair", { kind: "create", tasks: rows.filter(t => t.id === tid || ids.has(t.id)) });
      }
      const after = fraction > .5 && other?.status === "open";
      hint(row, after ? "tg-after" : "tg-before", { kind: "move", id: gid, before: beforeTask(rows, tasks, tid, after) });
    }
    function draw() {
      ghost.style.transform = `translate(${Math.max(4, Math.min(x - 24, innerWidth - ghost.offsetWidth - 8))}px,${Math.min(y + 14, innerHeight - ghost.offsetHeight - 8)}px) rotate(-1deg)`;
      locate();
    }
    function scroll() {
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        const dy = y < r.top + 44 ? -12 : y > r.bottom - 44 ? 12 : 0;
        if (dy) { scroller.scrollTop += dy; locate(); }
      }
      frame = requestAnimationFrame(scroll);
    }
    function start() {
      if (!el.isConnected || taken.current) return;
      taken.current = true;
      el.setPointerCapture(id);
      document.body.append(ghost);
      el.classList.add("tg-taken");
      draw();
      scroll();
    }
    function move(ev: PointerEvent) {
      if (ev.pointerId !== id) return;
      x = ev.clientX; y = ev.clientY;
      if (!taken.current && Math.hypot(x - startX, y - startY) > 6) {
        if (touch) return end();
        start();
      }
      if (taken.current) { ev.preventDefault(); draw(); }
    }
    function up(ev: PointerEvent) {
      if (ev.pointerId !== id) return;
      if (!taken.current) return end();
      x = ev.clientX; y = ev.clientY;
      locate();
      const drop = dest;
      end();
      if (drop?.kind === "create") api.create(drop.tasks);
      if (drop?.kind === "order") api.reorder(drop.ids);
      if (drop?.kind === "plan" && "plan" in source) api.movePlan(source.plan, drop.id);
      if (drop?.kind === "move" && "tasks" in source) api.move(source.tasks, drop.id, drop.before);
    }
    function keyboard(ev: KeyboardEvent) {
      if (ev.key === "Escape") { ev.stopPropagation(); end(); }
    }
    function prevent(ev: Event) { if (taken.current && ev.cancelable) ev.preventDefault(); }
    function end() {
      cancel.current = null;
      clearTimeout(delay);
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", end);
      removeEventListener("blur", end);
      removeEventListener("keydown", keyboard, true);
      removeEventListener("touchmove", prevent);
      if (taken.current) {
        taken.current = false;
        if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
        el.classList.remove("tg-taken");
        ghost.remove();
        clear();
        // После Esc кнопку могут отпустить гораздо позже. Гасим щелчок только на источнике
        // до следующего нажатия, не мешая клавиатуре и остальным карточкам.
        const suppress = (click: MouseEvent) => {
          if (click.detail) { click.stopPropagation(); click.preventDefault(); }
        };
        el.addEventListener("click", suppress, { capture: true, once: true });
        el.addEventListener("pointerdown", () => el.removeEventListener("click", suppress, true), { capture: true, once: true });
      }
    }
    cancel.current = end;
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", end);
    addEventListener("blur", end);
    addEventListener("keydown", keyboard, true);
    addEventListener("touchmove", prevent, { passive: false });
    if (touch) delay = window.setTimeout(start, 340);
  }
  return { begin, taken };
}
