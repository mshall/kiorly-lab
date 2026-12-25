import { GuideViewer } from "@kiorly/ui-components/guides";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/common";
import { useAuth } from "@/lib/auth";
import { KFB_GUIDES } from "./kfb-guides-data";
import { personasForRole, toGuideLocale } from "./kfb-guides";

/** Step-by-step guides for the signed-in role, in the UI language (ar/en/fr/es). The viewer is shared (`@kiorly/ui-components/guides`). */
export function HelpPage() {
  const { t, i18n } = useTranslation();
  const { me } = useAuth();
  const personas = personasForRole(me?.user.role);
  return (
    <>
      <PageHeader title={t("help.title")} sub={t("help.sub")} />
      {personas && personas.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="help-none">{t("help.none")}</p> : (
        <GuideViewer
          guides={KFB_GUIDES}
          locale={toGuideLocale(i18n.language)}
          allowedPersonas={personas}
          labels={{
            search: t("help.search"),
            draft: t("help.draft"),
            draftSource: t("help.draftSource"),
            fallback: t("help.fallback"),
            needsFeature: t("help.needsFeature"),
            open: t("help.open"),
            results: (count) => t("help.results", { count }),
            empty: t("help.empty"),
          }}
          renderLink={(href, text) => <Link to={href}>{text}</Link>}
        />
      )}
    </>
  );
}
