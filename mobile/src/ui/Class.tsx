// What can be done with a class.
import { core, type Klass } from "@/core";
import { REMOVE_ASK } from "../../../src/renderer/home/base/firstLogic";
import { ask, askText, menu, say } from "./kit";
export const classMenu = (k: Klass, gone?: () => void) =>
  menu(k.name, [
    { id: "class-rename", icon: "pen", label: "Rename", go: () => void askText({ id: "rename", title: "Rename class", value: k.name, hint: "Name", yes: "Save", max: 80 }).then((t) => { const r = t ? core.classes.rename(k.id, t) : null; if (r && !r.ok) say(r.text); }) },
    { id: "class-remove", icon: "trash", label: "Remove", bad: true, go: () => void ask({ id: "remove", title: `Remove ${k.name}?`, text: REMOVE_ASK(k.name).replace(/^.*?\? /, ""), yes: "Remove", bad: true }).then((y) => { if (y) gone?.(), core.classes.remove(k.id), say("Removed"); }) },
  ]);
