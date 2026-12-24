import i18n from "@/lib/i18n";
import { registerFrEs } from "@/lib/i18n-extra";

/** Help and guides page (KFB guide viewer) and its menu entry, merged at runtime like the other feature strings (the shared locale files stay untouched). fr and es are machine-written and NOT reviewed. */
const en = {
  nav: "Help and guides", title: "Help and guides", sub: "Step-by-step guides for your role. Pick a guide and follow the numbered steps.", search: "Search guides",
  draft: "Draft translation, not yet reviewed", fallback: "Shown in English: this guide is not translated yet", needsFeature: "Needs a feature that is switched on for your lab",
  open: "Open this screen", results: "{{count}} guides", empty: "No guide matches your search", draftSource: "Source text, not yet reviewed", none: "There are no guides for your role yet.",
};
const ar = {
  nav: "المساعدة والأدلة", title: "المساعدة والأدلة", sub: "أدلة خطوة بخطوة حسب دورك. اختر دليلاً واتبع الخطوات المرقّمة.", search: "ابحث في الأدلة",
  draft: "ترجمة مسودة لم تُراجع بعد", fallback: "يظهر بالإنجليزية: لم يُترجم هذا الدليل بعد", needsFeature: "يحتاج إلى خاصية مفعّلة لمعملك",
  open: "افتح هذه الشاشة", results: "{{count}} دليل", empty: "لا يوجد دليل يطابق بحثك", draftSource: "النص الأصلي لم يُراجع بعد", none: "لا توجد أدلة لدورك حتى الآن.",
};
const fr = {
  nav: "Aide et guides", title: "Aide et guides", sub: "Des guides pas à pas selon votre rôle. Choisissez un guide et suivez les étapes numérotées.", search: "Rechercher dans les guides",
  draft: "Traduction provisoire, pas encore relue", fallback: "Affiché en anglais : ce guide n'est pas encore traduit", needsFeature: "Nécessite une fonction activée pour votre laboratoire",
  open: "Ouvrir cet écran", results: "{{count}} guides", empty: "Aucun guide ne correspond à votre recherche", draftSource: "Texte source, pas encore relu", none: "Aucun guide n'est encore disponible pour votre rôle.",
};
const es = {
  nav: "Ayuda y guías", title: "Ayuda y guías", sub: "Guías paso a paso según su rol. Elija una guía y siga los pasos numerados.", search: "Buscar guías",
  draft: "Traducción provisional, aún sin revisar", fallback: "Se muestra en inglés: esta guía aún no está traducida", needsFeature: "Requiere una función activada para su laboratorio",
  open: "Abrir esta pantalla", results: "{{count}} guías", empty: "Ninguna guía coincide con su búsqueda", draftSource: "Texto original, aún sin revisar", none: "Aún no hay guías para su rol.",
};

i18n.addResourceBundle("en", "translation", { help: en }, true, false);
i18n.addResourceBundle("ar", "translation", { help: ar }, true, false);
registerFrEs("help", fr, es);
