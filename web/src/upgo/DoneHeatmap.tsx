import { useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import { useBreakpoint } from "../components/beyond/media/useBreakpoint";
import { useSettledResize } from "../components/beyond/measure/useSettledResize";
import Heatmap from "../components/beyond/primitives/heatmap";
import KeyValue from "../components/beyond/primitives/keyValue";
import { withArchived } from "../../../src/core/summary.ts";
import type { Project } from "./types";
import { dayKey, doneByDay, doneStats, doneWeeks } from "./upgoStore";

// Weeks shown: from the first done goal, at least MIN, at most a year (a few months on a phone).
const WEEKS = { min: 12, wide: 52, phone: 17 };
// Each week column wants about this many px (a 1.5rem square and its gap), so the calendar fills its width
// with older weeks instead of leaving the right side empty. 48px is the weekday labels.
const WEEK_PX = 30;
const LABELS_PX = 48;

/** Goals done per day as a calendar, dated by each goal's last update, with a few numbers beside it. */
export function DoneHeatmap({ project }: { project: Project }) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const lang = i18n.resolvedLanguage;
  const max = useBreakpoint() === "phone" ? WEEKS.phone : WEEKS.wide;
  const main = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useSettledResize(main, (entry) => setWidth(entry.contentRect.width));
  // A partial week can add a column, so one fewer than fits.
  const fit = width ? Math.floor((width - LABELS_PX) / WEEK_PX) - 1 : WEEKS.min;
  const values = useMemo(() => doneByDay(withArchived(project.items, project.archived)), [project.items, project.archived]);
  const end = new Date();
  const weekStart = lang === "de" ? 1 : 0;
  const weeks = doneWeeks(values, end, Math.min(Math.max(WEEKS.min, fit), max), max);
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - weeks * 7 + 1);
  const from = dayKey(start);
  const count = Object.entries(values).reduce((sum, [day, n]) => (day >= from ? sum + n : sum), 0);
  const stats = doneStats(values, end, weekStart);
  const date = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short" });
  const decimal = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
  const bestDay = stats.best && new Date(`${stats.best.day}T00:00`);

  return (
    <section className="upgoDoneMap" aria-labelledby={headingId}>
      <h3 id={headingId} className="upgoBurnUp__title">
        {t("upgo.heatmap.title", { count, weeks })}
      </h3>
      <p className="upgoBurnUp__note">{t("upgo.heatmap.note")}</p>
      <div className="upgoDoneMap__body">
        {/* The week count sizes the square cells to the width. A partial week can add a column. */}
        <div ref={main} className="upgoDoneMap__main" style={{ "--upgo-weeks": weeks + 1 } as CSSProperties}>
          <Heatmap
            className="upgoDoneMap__grid"
            values={values}
            start={start}
            end={end}
            weekStart={weekStart}
            locale={lang}
            label={t("upgo.heatmap.label")}
            formatValue={(v) => t("upgo.progress.doneValue", { count: v })}
            noValue={t("upgo.heatmap.none")}
            legend
            legendLabel={(_, upTo) => t("upgo.heatmap.upTo", { count: upTo })}
            less={t("upgo.heatmap.less")}
            more={t("upgo.heatmap.more")}
            keyHint={t("upgo.heatmap.keyHint")}
          />
        </div>
        <KeyValue
          className="upgoDoneMap__stats"
          emptyValue={t("upgo.heatmap.noBest")}
          items={[
            { label: t("upgo.heatmap.week"), value: decimal.format(stats.week) },
            { label: t("upgo.heatmap.best"), value: stats.best && bestDay ? t("upgo.heatmap.bestValue", { count: stats.best.count, date: date.format(bestDay) }) : "" },
            { label: t("upgo.heatmap.streak"), value: t("upgo.heatmap.days", { count: stats.streak }) },
            { label: t("upgo.heatmap.average"), value: decimal.format(stats.average) },
          ]}
        />
      </div>
    </section>
  );
}
