import { LOOSE } from "../taskgroups";
import type { TaskGroup } from "../types";

/** У обеих копий свои вымышленные задачи. Счётчики считаем по ним, включая скрытые строки. */
export type DemoTaskGroup = Pick<TaskGroup, "id" | "title" | "color" | "style" | "icon"> & { folded?: boolean };
export const exampleTaskGroups = (): DemoTaskGroup[] => [
  { id: 0, title: LOOSE, color: 0, style: "plain" },
  { id: 1, title: "Дом", color: 1, style: "tint" },
];
