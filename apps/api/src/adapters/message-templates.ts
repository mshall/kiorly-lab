export type Locale = "en" | "ar" | "fr" | "es";
interface T { subject?: string; text: string }

/**
 * Placeholder bodies for every template id (TODO_NEEDS_HUMAN, NH-LB-018: approved EN + AR wording and Meta template names).
 * Same rendering path in mock and real. NEVER put result values in a template (KLCRIT03): order numbers, ids and links only.
 */
export const MESSAGE_TEMPLATES: Record<string, { en: T; ar: T }> = {
  TODO_NEEDS_HUMAN_REPORT_DELIVERY: { en: { subject: "Your lab report is ready", text: "Your lab report for order {orderNumber} is ready. Open it securely: {link}" }, ar: { subject: "تقريرك المعملي جاهز", text: "تقرير التحاليل للطلب {orderNumber} جاهز. افتحه بأمان: {link}" } },
  TODO_NEEDS_HUMAN_RESULT_READY: { en: { subject: "Your lab report is ready", text: "Your lab report for order {orderNumber} is ready. Open it securely: {link}" }, ar: { subject: "تقريرك المعملي جاهز", text: "تقرير التحاليل للطلب {orderNumber} جاهز. افتحه بأمان: {link}" } },
  TODO_NEEDS_HUMAN_REPORT_EXPORT: { en: { subject: "Your scheduled report is ready", text: "Kiorly Lab: the scheduled report {name} for {period} is ready. Sign in to download it." }, ar: { subject: "تقريرك المجدول جاهز", text: "Kiorly Lab: التقرير المجدول {name} عن الفترة {period} جاهز. سجّل الدخول لتنزيله." } },
  CONVERSATION_REPLY: { en: { text: "{text}" }, ar: { text: "{text}" } },
  TODO_NEEDS_HUMAN_REPORT_CORRECTED: { en: { subject: "Corrected lab report", text: "A corrected report for order {orderNumber} is available. Please use the new version: {link}" }, ar: { subject: "تقرير معملي مصحح", text: "تم إصدار تقرير مصحح للطلب {orderNumber}. يرجى استخدام النسخة الجديدة: {link}" } },
  TODO_NEEDS_HUMAN_REPORT_OTP: { en: { text: "Your Kiorly Lab verification code is {otp}. Do not share it." }, ar: { text: "رمز التحقق الخاص بك في كيورلي لاب هو {otp}. لا تشاركه مع أحد." } },
  TODO_NEEDS_HUMAN_CRITICAL_ALERT: { en: { subject: "Critical result needs attention", text: "Kiorly Lab: order {orderNumber} has a result that needs urgent clinical attention. Please contact the laboratory now." }, ar: { subject: "نتيجة حرجة تحتاج إلى انتباه", text: "كيورلي لاب: الطلب {orderNumber} يحتوي على نتيجة تحتاج إلى انتباه سريري عاجل. يرجى التواصل مع المعمل الآن." } },
  TODO_NEEDS_HUMAN_CRITICAL_ESCALATION: { en: { subject: "Critical result escalated", text: "Kiorly Lab: order {orderNumber} critical result was not acknowledged in time (level {level})." }, ar: { subject: "تصعيد نتيجة حرجة", text: "كيورلي لاب: لم يتم الإقرار بالنتيجة الحرجة للطلب {orderNumber} في الوقت المحدد (المستوى {level})." } },
  TODO_NEEDS_HUMAN_RECOLLECTION_NOTICE: { en: { subject: "A new sample is needed", text: "Kiorly Lab: order {orderNumber} needs a new sample. Please contact us to arrange it." }, ar: { subject: "مطلوب عينة جديدة", text: "كيورلي لاب: الطلب {orderNumber} يحتاج إلى عينة جديدة. يرجى التواصل معنا للترتيب." } },
  TODO_NEEDS_HUMAN_COLLECTION_REMINDER: { en: { text: "Reminder: your home sample collection is scheduled for {slotStart}." }, ar: { text: "تذكير: موعد سحب العينة من المنزل في {slotStart}." } },
  TODO_NEEDS_HUMAN_SLA_ALERT: { en: { text: "Order {orderNumber} ({test}) exceeded its target turnaround time." }, ar: { text: "الطلب {orderNumber} ({test}) تجاوز الزمن المستهدف." } },
  TODO_NEEDS_HUMAN_SAFETY_PROMPT: { en: { text: "Safety check-in prompt for a home collection." }, ar: { text: "طلب تأكيد سلامة لزيارة سحب منزلية." } },
  TODO_NEEDS_HUMAN_SAFETY_ALERT: { en: { subject: "Collector safety alert", text: "A home-collection safety alert was raised. Check in with the collector now." }, ar: { subject: "تنبيه سلامة لأخصائي السحب", text: "تم رفع تنبيه سلامة لزيارة سحب منزلية. تواصل مع أخصائي السحب الآن." } },
  TODO_NEEDS_HUMAN_INVOICE_EMAIL: { en: { subject: "Your invoice {invoiceNumber}", text: "Invoice {invoiceNumber}: total {total} {currency}, outstanding {outstanding} {currency}." }, ar: { subject: "فاتورتك {invoiceNumber}", text: "الفاتورة {invoiceNumber}: الإجمالي {total} {currency}، المتبقي {outstanding} {currency}." } },
  TODO_NEEDS_HUMAN_PAYMENT_RECEIPT: { en: { subject: "Payment receipt {invoiceNumber}", text: "We received your payment of {amount} {currency} for invoice {invoiceNumber}. Thank you." }, ar: { subject: "إيصال دفع {invoiceNumber}", text: "استلمنا دفعتك بقيمة {amount} {currency} للفاتورة {invoiceNumber}. شكراً لك." } },
  TODO_NEEDS_HUMAN_PASSWORD_RESET: { en: { subject: "Reset your Kiorly Lab password", text: "Use this link within 30 minutes to choose a new password: {link}. If you did not ask for it, ignore this message." }, ar: { subject: "إعادة تعيين كلمة مرور كيورلي لاب", text: "استخدم هذا الرابط خلال 30 دقيقة لاختيار كلمة مرور جديدة: {link}. إذا لم تطلب ذلك فتجاهل هذه الرسالة." } },
  TODO_NEEDS_HUMAN_PAYMENT_LINK: { en: { subject: "Pay invoice {invoiceNumber}", text: "Pay {amount} {currency} for invoice {invoiceNumber} securely: {link}" }, ar: { subject: "ادفع الفاتورة {invoiceNumber}", text: "ادفع {amount} {currency} للفاتورة {invoiceNumber} بأمان: {link}" } },
};

/**
 * KIORLY_I18N_FR_ES (W2-LB-API): French (vous) and Spanish (usted) wording, MACHINE_DRAFT, for the operational templates only.
 * Clinical, financial and safety templates (report delivery and correction, result ready, critical alerts, recollection, safety prompts, invoices,
 * receipts, payment links) are NOT here on purpose: they are NEEDS_NATIVE_REVIEW (critical-keys.json), so a French or Spanish recipient gets the
 * approved English source and the provider is told it is English (`servedLocale`). Never put result values in a template (KLCRIT03).
 */
export const FR_ES_TEMPLATES: Record<string, { fr: T; es: T }> = {
  TODO_NEEDS_HUMAN_REPORT_EXPORT: { fr: { subject: "Votre rapport planifié est prêt", text: "Kiorly Lab : le rapport planifié {name} pour {period} est prêt. Connectez-vous pour le télécharger." }, es: { subject: "Su informe programado está listo", text: "Kiorly Lab: el informe programado {name} de {period} está listo. Inicie sesión para descargarlo." } },
  CONVERSATION_REPLY: { fr: { text: "{text}" }, es: { text: "{text}" } },
  TODO_NEEDS_HUMAN_REPORT_OTP: { fr: { text: "Votre code de vérification Kiorly Lab est {otp}. Ne le communiquez à personne." }, es: { text: "Su código de verificación de Kiorly Lab es {otp}. No lo comparta con nadie." } },
  TODO_NEEDS_HUMAN_COLLECTION_REMINDER: { fr: { text: "Rappel : votre prélèvement à domicile est prévu le {slotStart}." }, es: { text: "Recordatorio: su toma de muestras a domicilio está programada para el {slotStart}." } },
  TODO_NEEDS_HUMAN_SLA_ALERT: { fr: { text: "La demande {orderNumber} ({test}) a dépassé son délai de rendu cible." }, es: { text: "La orden {orderNumber} ({test}) superó su tiempo de respuesta objetivo." } },
  TODO_NEEDS_HUMAN_PASSWORD_RESET: { fr: { subject: "Réinitialisez votre mot de passe Kiorly Lab", text: "Utilisez ce lien dans les 30 minutes pour choisir un nouveau mot de passe : {link}. Si vous ne l'avez pas demandé, ignorez ce message." }, es: { subject: "Restablezca su contraseña de Kiorly Lab", text: "Use este enlace en los próximos 30 minutos para elegir una contraseña nueva: {link}. Si no lo solicitó, ignore este mensaje." } },
};

/** Any BCP-47 tag to a supported locale (English when unknown). */
export const toLocale = (x: unknown): Locale => { const b = typeof x === "string" ? x.toLowerCase().split(/[-_]/)[0] : ""; return b === "ar" || b === "fr" || b === "es" ? b : "en"; };

/** The locale a template can really be served in: fr/es only where wording exists above, else English (never a machine draft for critical copy). */
export const servedTemplateLocale = (templateId: string, locale: Locale): Locale => ((locale === "fr" || locale === "es") && !FR_ES_TEMPLATES[templateId] ? "en" : locale);

const fill = (s: string, p: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(p[k] ?? `{${k}}`));

export function renderMessage(templateId: string, params: Record<string, string | number> = {}, locale: Locale = "en"): { subject?: string; text: string } {
  const t = MESSAGE_TEMPLATES[templateId];
  if (!t) return { text: `Kiorly Lab notification (${templateId})` };
  const served = servedTemplateLocale(templateId, locale);
  const l = (served === "fr" || served === "es" ? FR_ES_TEMPLATES[templateId]?.[served] : t[served]) ?? t.en;
  return { subject: l.subject ? fill(l.subject, params) : undefined, text: fill(l.text, params) };
}
