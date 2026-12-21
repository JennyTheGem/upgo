import { useTranslation } from "react-i18next";

import { useBreakpoint } from "../components/beyond/media/useBreakpoint";
import Alert from "../components/beyond/primitives/alert";
import Badge from "../components/beyond/primitives/badge";
import Button from "../components/beyond/primitives/button";
import DropdownMenu, { MenuChevron, type MenuEntry } from "../components/beyond/primitives/dropdownMenu";
import KeyValue from "../components/beyond/primitives/keyValue";
import Sheet from "../components/beyond/primitives/sheet";
import { Markdown } from "./Markdown";
import { useGoalPanels } from "./panels";
import { Related } from "./Related";
import type { Goal, Project, Suggestion } from "./types";
import { dayTime } from "./upgoStore";

/** A suggestion read in full, with Edit and Promote at the end. `twin` is the dropped goal it repeats. */
export function SuggestionDetail({
  project,
  suggestion: s,
  twin,
  open,
  promote,
  onClose,
  onEdit,
}: {
  project: Project;
  suggestion: Suggestion | undefined;
  twin?: Goal;
  open: boolean;
  promote: MenuEntry[];
  onClose: () => void;
  onEdit: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { view } = useGoalPanels();
  const phone = useBreakpoint() === "phone";
  const ms = s ? dayTime(s.created) : NaN;
  const section = project.sections.find((x) => x.n === s?.section);
  return (
    <Sheet
      open={open && !!s}
      onClose={onClose}
      side={phone ? "bottom" : "right"}
      snapPoints={phone ? [0.92] : undefined}
      title={s?.title ?? ""}
      description={s ? <span className="upgoMono">{s.id}</span> : undefined}
      className="upgoGoalDetail"
    >
      {s && (
        <div className="upgoGoalDetail__body">
          {twin && (
            <Alert
              tone="warning"
              title={t("upgo.suggestions.twinTitle", { title: twin.title })}
              action={
                <Button
                  size="sm"
                  tone="ghost"
                  onClick={() => {
                    onClose();
                    view(twin.id);
                  }}
                >
                  {t("upgo.suggestions.twinOpen")}
                </Button>
              }
            >
              {twin.note?.trim() || t("upgo.suggestions.twinNoReason")}
            </Alert>
          )}
          {s.body ? <Markdown className="upgoGoalDetail__prose" text={s.body} /> : <p className="upgoGoalDetail__text">{t("upgo.detail.empty")}</p>}
          <KeyValue
            items={[
              { label: t("upgo.editor.section"), value: section?.title ?? t("upgo.sections.none") },
              ...(s.size ? [{ label: t("upgo.editor.size"), value: <Badge size="sm">{t(`upgo.size.${s.size}`)}</Badge> }] : []),
              { label: t("upgo.detail.suggested"), value: Number.isNaN(ms) ? s.created : new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: "medium" }).format(ms) },
            ]}
          />
          {!!s.related?.length && <Related projectId={project.id} refs={s.related} onOpen={onClose} />}
        </div>
      )}
      {s && (
        <div className="upgoGoalDetail__actions">
          <Button tone="secondary" icon="iconify:edit-outline" onClick={onEdit}>
            {t("upgo.goal.edit")}
          </Button>
          <DropdownMenu items={promote} label={t("upgo.suggestions.promote")}>
            <Button tone="secondary" icon="iconify:arrow-upward" iconEnd={<MenuChevron />}>
              {t("upgo.suggestions.promote")}
            </Button>
          </DropdownMenu>
        </div>
      )}
    </Sheet>
  );
}
