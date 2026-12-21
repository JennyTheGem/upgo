import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import Button from "../components/beyond/primitives/button";
import { toast } from "../components/beyond/primitives/toast/toastQueue";
import { useGoalPanels } from "./panels";
import { projectPath, useUpgo } from "./upgoStore";

/** Related goals as buttons. One in another project opens there. */
export function Related({ projectId, refs, onOpen }: { projectId: string; refs: string[]; onOpen?: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { view } = useGoalPanels();
  const open = (ref: string) => {
    const [project, goal] = ref.split(":");
    if (project === projectId) {
      if (view(goal)) onOpen?.();
      return;
    }
    if (!useUpgo.getState().projects.some((p) => p.id === project)) return void toast.error(t("upgo.related.noProject", { project }), { key: "upgo-op" });
    onOpen?.();
    navigate(projectPath(project), { state: { goal } });
  };
  return (
    <section className="upgoGoalDetail__part">
      <h3 className="upgoGoalDetail__heading">{t("upgo.editor.related")}</h3>
      <p className="upgoGoalDetail__chips">
        {refs.map((ref) => (
          <Button key={ref} size="sm" tone="secondary" className="upgoMono upgoRelated" title={t("upgo.related.open", { ref })} onClick={() => open(ref)}>
            {ref}
          </Button>
        ))}
      </p>
    </section>
  );
}
