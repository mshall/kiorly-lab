import i18n from "@/lib/i18n";

/** Wording of the Twinlit overview on the dashboard, merged at runtime under `dashtw` (like the top bar strings, so the pinned locale files stay as they are). French and Spanish follow the usual review. */
const EN = {
  "note": "Figures from this laboratory's own records, as of the last refresh.",
  "label": "Laboratory overview",
  "ordersPerDay": "Orders per day",
  "vsPrevious": "vs the previous {{n}} days",
  "previousDays": "Previous {{n}} days",
  "today": "Today",
  "yesterday": "Yesterday",
  "tatOnTarget": "Turnaround on target",
  "tatOf": "{{a}} of {{b}} tests",
  "noTests": "No tests tracked yet",
  "doneLate": "Finished late",
  "attention": "Needs attention",
  "open": "open",
  "attentionLine": "Critical alerts {{a}} · QC blocks {{b}}",
  "orders": "orders",
  "today2": "Waiting on you",
  "awaitValidation": " results await validation, and ",
  "awaitRelease": " signed reports are not yet released.",
  "widget": "Widget",
  "range": "Range",
  "chart": "chart",
};
const AR = {
  "note": "أرقام من سجلات هذا المعمل نفسه حتى آخر تحديث.",
  "label": "نظرة عامة على المعمل",
  "ordersPerDay": "الطلبات يوميًا",
  "vsPrevious": "مقارنة بالأيام الـ{{n}} السابقة",
  "previousDays": "الأيام الـ{{n}} السابقة",
  "today": "اليوم",
  "yesterday": "أمس",
  "tatOnTarget": "زمن الإنجاز ضمن الهدف",
  "tatOf": "{{a}} من {{b}} فحصًا",
  "noTests": "لا توجد فحوص مُتابَعة بعد",
  "doneLate": "انتهت متأخرة",
  "attention": "يحتاج انتباهك",
  "open": "مفتوح",
  "attentionLine": "تنبيهات حرجة {{a}} · إيقافات الجودة {{b}}",
  "orders": "طلبات",
  "today2": "بانتظارك",
  "awaitValidation": " نتيجة تنتظر الاعتماد، و",
  "awaitRelease": " تقرير موقّع لم يُصدر بعد.",
  "widget": "عنصر",
  "range": "المدى",
  "chart": "رسم",
};
i18n.addResourceBundle("en", "translation", { dashtw: EN }, true, false);
i18n.addResourceBundle("ar", "translation", { dashtw: AR }, true, false);
export const twinlitStrings = { EN, AR };
