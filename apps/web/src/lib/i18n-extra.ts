import i18n from "./i18n";
import { withoutHeld } from "./i18n-held";

/** KIORLY_I18N_FR_ES: registers a feature's French and Spanish strings beside its English and Arabic ones (additive; ar and en are untouched).
 *  `held` names the critical (clinical, consent, financial, legal) parts, which are not native-approved and so are never registered: the English source shows instead. */
export function registerFrEs(ns: string, fr: Record<string, unknown>, es: Record<string, unknown>, held: readonly string[] = [], deep = true): void {
  i18n.addResourceBundle("fr", "translation", { [ns]: withoutHeld(fr, held) }, deep, true);
  i18n.addResourceBundle("es", "translation", { [ns]: withoutHeld(es, held) }, deep, true);
}
