import type { TFunction } from "i18next";

import type { MenuEntry } from "../components/beyond/primitives/dropdownMenu";
import { toast } from "../components/beyond/primitives/toast/toastQueue";
import { copyText } from "../components/beyond/utils";
import type { Goal } from "./types";
import { formatForAgent, PROMPTS, type Prompt } from "./upgoStore";

/** One menu item per prompt wrapper. */
export const promptItems = (t: TFunction, pick: (prompt: Prompt) => void): MenuEntry[] =>
  (Object.keys(PROMPTS) as Prompt[]).map((p) => ({ id: p, label: t(`upgo.select.prompt.${p}`), onSelect: () => pick(p) }));

/** Copies the goals for an agent, with a prompt on top if given, and says how it went. */
export async function copyGoals(goals: Pick<Goal, "id" | "title" | "body">[], prompt: Prompt | undefined, t: TFunction, copied = "upgo.select.copied") {
  try {
    await copyText(formatForAgent(goals, prompt));
    toast.success(t(copied, { count: goals.length }), { key: "upgo-copy" });
  } catch {
    toast.error(t("upgo.select.copyFailed"), { key: "upgo-copy" });
  }
}
