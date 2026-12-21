import { useTranslation } from "react-i18next";
import { Navigate, Route, Routes } from "react-router";

import { Island } from "./Island";
import AppShell from "./components/beyond/primitives/appShell";
import UpgoPanel from "./upgo/UpgoPanel";
import { UPGO } from "./upgo/upgoStore";

export default function App() {
  const { t } = useTranslation();
  return (
    <AppShell labels={{ skip: t("shell.skip") }}>
      <h1 className="sr-only">{t("app.name")}</h1>
      <Island />
      <Routes>
        <Route path={`${UPGO}/:project?`} element={<UpgoPanel />} />
        <Route path="*" element={<Navigate to={UPGO} replace />} />
      </Routes>
    </AppShell>
  );
}
