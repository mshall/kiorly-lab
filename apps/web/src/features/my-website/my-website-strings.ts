import i18n from "@/lib/i18n";
import { registerFrEs } from "@/lib/i18n-extra";

/** Menu entry that leads to the provider website workspace. fr and es are machine-written and NOT reviewed. */
i18n.addResourceBundle("en", "translation", { myWebsite: { "nav": "My Website" } }, true, false);
i18n.addResourceBundle("ar", "translation", { myWebsite: { "nav": "موقعي الإلكتروني" } }, true, false);
registerFrEs("myWebsite", { "nav": "Mon site web" }, { "nav": "Mi sitio web" }, [], false);
