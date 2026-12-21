import { useState } from "react";
import { useTranslation } from "react-i18next";

import Icon from "../components/beyond/icon/Icon";
import { MoreGlyph, PlusGlyph } from "../components/beyond/icon/statusGlyphs";
import Accordion from "../components/beyond/primitives/accordion";
import Badge from "../components/beyond/primitives/badge";
import Button from "../components/beyond/primitives/button";
import Dialog from "../components/beyond/primitives/dialog";
import DropdownMenu from "../components/beyond/primitives/dropdownMenu";
import EmptyState from "../components/beyond/primitives/emptyState";
import { Markdown } from "./Markdown";
import { undoToast } from "./offerUndo";
import type { Project, Trap } from "./types";
import { TrapEditor } from "./TrapEditor";
import { useUpgo } from "./upgoStore";

/** The project's traps, folded at the top of the goals, with add, edit and delete. */
export function Traps({ project }: { project: Project }) {
  const { t } = useTranslation();
  const run = useUpgo((s) => s.run);
  const [editor, setEditor] = useState<{ trap?: Trap; open: boolean; key: number }>({ open: false, key: 0 });
  const openEditor = (trap?: Trap) => setEditor((e) => ({ trap, open: true, key: e.key + 1 }));
  // The trap stays set while the dialog closes, so its title does not vanish.
  const [removing, setRemoving] = useState<{ trap?: Trap; open: boolean; key: number }>({ open: false, key: 0 });
  const closeRemoving = () => setRemoving((r) => ({ ...r, open: false }));
  const [open, setOpen] = useState<string[]>([]);
  const common = { cancelLabel: t("upgo.cancel"), errorLabel: t("upgo.failedShort"), successLabel: "" };

  return (
    <div className="upgoTraps">
      <Accordion type="multiple" value={open} onValueChange={setOpen} level={3} className="upgoTraps__fold">
        <Accordion.Item
          value="traps"
          title={
            <span className="upgoTraps__title">
              <Icon name="iconify:warning-outline" size="1.1em" color="currentColor" />
              {t("upgo.traps.title")}
              <Badge size="sm">{project.traps.length}</Badge>
            </span>
          }
        >
          {project.traps.length ? (
            <ul className="upgoTraps__list">
              {project.traps.map((trap) => (
                <li key={trap.id} className="upgoTrap">
                  <div className="upgoTrap__text">
                    <p className="upgoTrap__title">{trap.title}</p>
                    {trap.body && <Markdown className="upgoTrap__body" text={trap.body} />}
                  </div>
                  <DropdownMenu
                    items={[
                      { id: "edit", label: t("upgo.traps.edit"), icon: "iconify:edit-outline", onSelect: () => openEditor(trap) },
                      { id: "delete", label: t("upgo.traps.delete"), icon: "iconify:delete-outline", tone: "danger", onSelect: () => setRemoving((r) => ({ trap, open: true, key: r.key + 1 })) },
                    ]}
                    label={t("upgo.traps.actions", { title: trap.title })}
                  >
                    <Button tone="ghost" shape="circle" size="sm" icon={<MoreGlyph />} label={t("upgo.traps.actions", { title: trap.title })} tooltip={false} />
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title={t("upgo.traps.none")} />
          )}
        </Accordion.Item>
      </Accordion>
      <Button tone="ghost" shape="circle" size="sm" icon={<PlusGlyph />} label={t("upgo.traps.add")} className="upgoTraps__add" onClick={() => openEditor()} />

      <TrapEditor key={`editor-${editor.key}`} project={project} trap={editor.trap} open={editor.open} onClose={() => setEditor((e) => ({ ...e, open: false }))} onSaved={() => setOpen(["traps"])} />
      <Dialog.Confirm
        key={`remove-${removing.key}`}
        {...common}
        open={removing.open}
        destructive
        title={t("upgo.traps.deleteTitle")}
        description={removing.trap?.title}
        confirmLabel={t("upgo.traps.delete")}
        onCancel={closeRemoving}
        onConfirm={async () => {
          if (removing.trap) {
            const { id, title, body } = removing.trap;
            const at = project.traps.findIndex((x) => x.id === id);
            await run(project.id, { op: "trapDelete", id });
            undoToast(t, t("upgo.traps.deletedToast", { title }), () => run(project.id, { op: "trapAdd", id, title, body, at }));
          }
          closeRemoving();
        }}
      />
    </div>
  );
}
