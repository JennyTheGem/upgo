import { useId, useMemo } from "react";
import { useTranslation } from "react-i18next";

import EmptyState from "../components/beyond/primitives/emptyState";
import LineChart from "../components/beyond/primitives/lineChart";
import { withArchived } from "../../../src/core/summary.ts";
import type { Project } from "./types";
import { burnUp } from "./upgoStore";

/** Goals done over time under the line of all goals at that time. */
export function BurnUpChart({ project }: { project: Project }) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const data = useMemo(() => burnUp(withArchived(project.items, project.archived)), [project.items, project.archived]);
  const date = useMemo(() => new Intl.DateTimeFormat(i18n.resolvedLanguage, { day: "numeric", month: "short", year: "numeric" }), [i18n.resolvedLanguage]);
  if (data.dates.length < 2) return <EmptyState title={t("upgo.progress.empty")} />;

  const done = data.done.at(-1)!;
  const total = data.total.at(-1)!;
  const max = Math.max(...data.total, 1);
  return (
    <section className="upgoBurnUp" aria-labelledby={headingId}>
      <h3 id={headingId} className="upgoBurnUp__title">
        {t("upgo.progress.headline", { done, total })}
      </h3>
      <p className="upgoBurnUp__note">{t("upgo.progress.note")}</p>
      <div className="upgoBurnUp__plot">
        <div aria-hidden>
          <LineChart className="upgoBurnUp__chart upgoBurnUp__chart--total" data={data.total} min={0} max={max} label={t("upgo.progress.chartLabel")} interactive={false} />
        </div>
        <LineChart
          className="upgoBurnUp__chart"
          data={data.done}
          min={0}
          max={max}
          label={t("upgo.progress.chartLabel")}
          area
          marker
          interactive
          formatValue={(v) => t("upgo.progress.doneValue", { count: Math.round(v) })}
          pointLabel={(i) => t("upgo.progress.point", { date: date.format(data.dates[i]), total: data.total[i] })}
          keyHint={t("upgo.progress.keyHint")}
          nameHeader={t("upgo.progress.dateHeader")}
          valueHeader={t("upgo.progress.doneHeader")}
        />
      </div>
      <p className="upgoBurnUp__axis" aria-hidden>
        <span>{date.format(data.dates[0])}</span>
        <span>{date.format(data.dates.at(-1)!)}</span>
      </p>
    </section>
  );
}
