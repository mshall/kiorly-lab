import i18n from "@/lib/i18n";
import { GROWTH_AR, GROWTH_EN } from "./growth-strings-data";
import { registerFrEs } from "@/lib/i18n-extra";
import { ES as GROWTH_ES, FR as GROWTH_FR } from "./growth-fr-es";

/** Growth strings live beside the feature and are merged into the app bundle at runtime, so the shared locale files stay untouched (same pattern as the Quick setup strings). */
i18n.addResourceBundle("en", "translation", { growth: GROWTH_EN }, true, true);
i18n.addResourceBundle("ar", "translation", { growth: GROWTH_AR }, true, true);
// Commission statements and rates are financial (critical list): held, so the English source shows until a native finance reviewer approves them.
registerFrEs("growth", GROWTH_FR, GROWTH_ES, ["stmt", "rate", "statementTitle", "statementNone"]);
