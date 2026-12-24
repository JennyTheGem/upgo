import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import { isUpgoId } from "../../../src/core/api.ts";

import Icon from "../components/beyond/icon/Icon";
import Badge from "../components/beyond/primitives/badge";
import ContextMenu from "../components/beyond/primitives/contextMenu";
import Dialog from "../components/beyond/primitives/dialog";
import type { MenuEntry } from "../components/beyond/primitives/dropdownMenu";
import ProgressBar from "../components/beyond/primitives/progressBar";
import ScrollArea from "../components/beyond/primitives/scrollArea";
import Skeleton from "../components/beyond/primitives/skeleton";
import { toast } from "../components/beyond/primitives/toast/toastQueue";
import type { ProjectSummary } from "./types";
import { isFinished, nowForAgent, overviewPath, plannedOf, projectName, projectPath, slugify, sortProjects, UPGO, useFavorites, useUpgo } from "./upgoStore";

const SKELETON_ROWS = 6;

function Row({ p, title, current, favorite }: { p: ProjectSummary; title: string; current: boolean; favorite: boolean }) {
  const { t } = useTranslation();
  const finished = isFinished(p);
  return (
    <li className="upgoRow" data-project={p.id}>
      <Link to={projectPath(p.id)} className="upgoProject" aria-current={current ? "page" : undefined} title={p.path}>
        <span className="upgoProject__title">
          {favorite && <Icon name="iconify:star" size="0.875rem" color="currentColor" className="upgoProject__star" alt={t("upgo.projects.favoriteMark")} />}
          <span className="upgoProject__name">{title}</span>
        </span>
        <span className="upgoProject__counts">
          {p.working > 0 && (
            <Badge size="sm" tone="accent" dot>
              <span aria-hidden>{p.working}</span>
              <span className="sr-only">{t("upgo.projects.working", { count: p.working })}</span>
            </Badge>
          )}
          {finished ? (
            <Icon name="iconify:check-circle" size="1rem" color="currentColor" alt={t("upgo.projects.finishedOne")} />
          ) : (
            <>
              <span aria-hidden>{p.open}</span>
              <span className="sr-only">{t("upgo.projects.open", { count: p.open })}</span>
            </>
          )}
        </span>
        {p.error ? (
          <span className="upgoProject__error" title={p.error}>
            {t("upgo.projects.broken", { error: p.error })}
          </span>
        ) : (
          <ProgressBar className="upgoProject__meter" size="sm" value={p.done} max={Math.max(plannedOf(p), 1)} aria-label={t("upgo.progress.headline", { done: p.done, total: plannedOf(p) })} />
        )}
      </Link>
    </li>
  );
}

type Ask = { kind: "rename" | "forget"; p: ProjectSummary; name: string };

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The overview link, then every registered project with its open count and a done bar. Favourites first, finished projects in their own group.
 *  Each row has a context menu (right-click, long-press, Shift+F10 or the menu key): open, favourite, copy Now goals or the path, rename, unregister. */
export function ProjectList({ projects, current, overview, loading }: { projects: ProjectSummary[]; current?: string; overview?: boolean; loading: boolean }) {
  const { t } = useTranslation();
  const openId = useId();
  const doneId = useId();
  const names = projects.map((p) => projectName(p.path));
  // Two checkouts with one folder name show their full path.
  const title = (p: ProjectSummary) => {
    const name = projectName(p.path);
    return names.indexOf(name) !== names.lastIndexOf(name) ? p.path : name;
  };
  const [favorites, setFavorites, toggle] = useFavorites();
  const [ask, setAsk] = useState<{ ask: Ask | null; open: boolean; key: number }>({ ask: null, open: false, key: 0 });
  const navigate = useNavigate();
  const renameProject = useUpgo((s) => s.renameProject);
  const forgetProject = useUpgo((s) => s.forgetProject);
  const open = (kind: Ask["kind"], p: ProjectSummary) => setAsk((a) => ({ ask: { kind, p, name: title(p) }, open: true, key: a.key + 1 }));
  const close = () => setAsk((a) => ({ ...a, open: false }));

  const copyNow = async (id: string) => {
    try {
      const { text, count } = await nowForAgent(id);
      await navigator.clipboard.writeText(text);
      toast.success(t("upgo.projects.copied", { count }));
    } catch (err) {
      toast.error(t("upgo.projects.copyFailed", { error: message(err) }));
    }
  };

  const copyPath = async (path: string) => {
    try {
      await navigator.clipboard.writeText(path);
      toast.success(t("upgo.projects.copiedPath"));
    } catch (err) {
      toast.error(t("upgo.projects.copyFailed", { error: message(err) }));
    }
  };

  const menu = (target: Element): MenuEntry[] => {
    const p = projects.find((x) => x.id === target.closest("[data-project]")?.getAttribute("data-project"));
    if (!p) return [];
    const favorite = favorites.includes(p.id);
    return [
      { id: "open", label: t("upgo.projects.openIt"), icon: "iconify:arrow-forward", onSelect: () => void navigate(projectPath(p.id)) },
      { id: "favorite", label: t(favorite ? "upgo.projects.unfavorite" : "upgo.projects.favorite"), icon: favorite ? "iconify:star-outline" : "iconify:star", onSelect: () => toggle(p.id) },
      { id: "copy", label: t("upgo.projects.copyNow"), icon: "iconify:content-copy", disabled: !p.now.length, onSelect: () => void copyNow(p.id) },
      { id: "path", label: t("upgo.projects.copyPath"), icon: "iconify:content-copy", onSelect: () => void copyPath(p.path) },
      { id: "rename", label: t("upgo.projects.rename"), icon: "iconify:edit", onSelect: () => open("rename", p) },
      { type: "divider", id: "d1" },
      { id: "forget", label: t("upgo.projects.forget"), icon: "iconify:delete-outline", tone: "danger", onSelect: () => open("forget", p) },
    ];
  };

  const rename = async (raw: string) => {
    const p = ask.ask!.p;
    const to = slugify(raw);
    if (to === p.id) return close();
    const out = await renameProject(p.id, to);
    setFavorites((f) => f.map((x) => (x === p.id ? out.id : x)));
    if (out.failed.length) toast.warning(t("upgo.projects.renamedPartly", { id: out.id, old: p.id, failed: out.failed.join(", ") }));
    else toast.success(t("upgo.projects.renamed", { id: out.id }));
    if (current === p.id) navigate(projectPath(out.id), { replace: true });
    close();
  };

  const forget = async () => {
    const { p, name } = ask.ask!;
    await forgetProject(p.id);
    setFavorites((f) => f.filter((x) => x !== p.id));
    toast.success(t("upgo.projects.forgotten", { name }));
    if (current === p.id) navigate(UPGO, { replace: true });
    close();
  };

  const row = (p: ProjectSummary) => <Row key={p.id} p={p} title={title(p)} current={p.id === current} favorite={favorites.includes(p.id)} />;
  const sorted = sortProjects(projects, favorites);
  const active = sorted.filter((p) => !isFinished(p));
  const finished = sorted.filter(isFinished);

  return (
    <nav className="upgoSide" aria-label={t("upgo.projects.label")} aria-busy={loading || undefined}>
      <ScrollArea className="upgoSide__scroll" tabStop={false}>
        {loading && !projects.length ? (
          <ul className="upgoProjects">
            {Array.from({ length: SKELETON_ROWS }, (_, i) => (
              <li key={i} className="upgoProject upgoProject--skeleton">
                <Skeleton shape="text" style={{ inlineSize: `${45 + ((i * 23) % 40)}%` }} />
                <Skeleton />
              </li>
            ))}
          </ul>
        ) : (
          <>
            <ul className="upgoProjects upgoProjects--overview">
              <li className="upgoRow">
                <Link to={overviewPath} className="upgoProject" aria-current={overview ? "page" : undefined}>
                  <span className="upgoProject__title">
                    <Icon name="iconify:dashboard-outline" size="1rem" color="currentColor" className="upgoProject__icon" />
                    <span className="upgoProject__name">{t("upgo.overview.title")}</span>
                  </span>
                </Link>
              </li>
            </ul>
            {active.length > 0 && (
              <>
                <h3 id={openId} className="upgoSide__heading">
                  {t("upgo.projects.label")}
                </h3>
                <ContextMenu items={menu} label={t("upgo.projects.menu")}>
                  <ul className="upgoProjects" aria-labelledby={openId}>
                    {active.map(row)}
                  </ul>
                </ContextMenu>
              </>
            )}
            {finished.length > 0 && (
              <>
                <h3 id={doneId} className="upgoSide__heading">
                  {t("upgo.projects.finished")}
                </h3>
                <ContextMenu items={menu} label={t("upgo.projects.menu")}>
                  <ul className="upgoProjects" aria-labelledby={doneId}>
                    {finished.map(row)}
                  </ul>
                </ContextMenu>
              </>
            )}
          </>
        )}
      </ScrollArea>
      {ask.ask?.kind === "rename" && (
        <Dialog.Prompt
          key={ask.key}
          open={ask.open}
          onCancel={close}
          title={t("upgo.projects.renameTitle", { name: ask.ask.name })}
          description={t("upgo.projects.renameDescription")}
          label={t("upgo.projects.renameLabel")}
          defaultValue={ask.ask.p.id}
          required
          requiredError={t("upgo.projects.renameInvalid")}
          validate={(v) => (isUpgoId(slugify(v)) ? undefined : t("upgo.projects.renameInvalid"))}
          inputProps={{ autoComplete: "off", spellCheck: false }}
          submitLabel={t("upgo.projects.rename")}
          cancelLabel={t("upgo.cancel")}
          errorLabel={t("upgo.failedShort")}
          successLabel=""
          onSubmit={rename}
        />
      )}
      {ask.ask?.kind === "forget" && (
        <Dialog.Confirm
          key={ask.key}
          open={ask.open}
          onCancel={close}
          destructive
          title={t("upgo.projects.forgetTitle", { name: ask.ask.name })}
          description={t("upgo.projects.forgetDescription")}
          confirmLabel={t("upgo.projects.forget")}
          cancelLabel={t("upgo.cancel")}
          errorLabel={t("upgo.failedShort")}
          successLabel=""
          onConfirm={forget}
        />
      )}
    </nav>
  );
}
