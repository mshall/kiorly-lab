import { L, guide, step } from "../../../../tools/guides/author.mjs";
export default guide({
  guideId: "lab.approver.release-report", slug: "release-report", taskId: "lab.report.release", persona: "approver", module: "reports", riskTier: "clinical",
  surfaces: ["apps/web/src/features/release/ReleasePage.tsx", "apps/web/src/features/orders/OrderDetailPage.tsx", "apps/web/src/components/AppShell.tsx"],
  route: "/release", deepLink: "/release", breadcrumb: ["nav.groups.lab", "nav.release"],
  requires: { predicate: { allPerm: ["reports.read", "reports.release"] } }, device: "web", mobile: "desktopOnly",
  related: ["lab.approver.authorize-sign", "lab.reception.delivery-status", "lab.approver.corrections-revocation"],
  steps: [
    step("s1", "open", "nav.release"),
    step("s2", "look", "release.signedNotReleased", L("find the order; the badges show the consented channels, or {{order.noConsent}}", "ابحث عن الطلب؛ تعرض الشارات القنوات الموافَق عليها أو {{order.noConsent}}", "repérez la commande ; les badges montrent les canaux consentis, ou {{order.noConsent}}", "busque el pedido; las insignias muestran los canales consentidos, o {{order.noConsent}}")),
    step("s3", "click", "order.release"),
    step("s4", "within", "ux.preview.title", L("check the PDF preview on the left; use {{ux.preview.download}} for a copy", "افحص معاينة PDF على اليسار؛ واستخدم {{ux.preview.download}} للحصول على نسخة", "vérifiez l'aperçu PDF à gauche ; utilisez {{ux.preview.download}} pour en obtenir une copie", "revise la vista previa del PDF a la izquierda; use {{ux.preview.download}} para obtener una copia")),
    step("s5", "within", "order.releaseTitle", L("tick only the channels you need; a greyed channel has no consent", "فعّل القنوات التي تحتاجها فقط؛ والقناة الباهتة بلا موافقة", "cochez seulement les canaux nécessaires ; un canal grisé n'a pas de consentement", "marque solo los canales que necesita; un canal en gris no tiene consentimiento")),
    step("s6", "click", "order.release", null, { api: ["POST reports/:id/release"] }),
  ],
  branches: [
    { when: { not: { state: "consentOnFile" } }, text: L("With {{order.noConsent}} every channel is greyed and {{order.release}} stays disabled. Ask reception to record the patient's consent on the order. Releasing without consent is not possible.", "مع {{order.noConsent}} تكون كل القنوات باهتة ويبقى {{order.release}} معطلًا. اطلب من الاستقبال تسجيل موافقة المريض في الطلب. لا يمكن التسليم بدون موافقة.", "Avec {{order.noConsent}}, tous les canaux sont grisés et {{order.release}} reste désactivé. Demandez à l'accueil d'enregistrer le consentement du patient sur la commande. La diffusion sans consentement est impossible.", "Con {{order.noConsent}} todos los canales aparecen en gris y {{order.release}} sigue deshabilitado. Pida a recepción que registre el consentimiento del paciente en el pedido. No se puede entregar sin consentimiento.") },
    { when: { state: "referredOrder" }, text: L("For an order referred by a partner lab the channel {{channel.LAB_NETWORK}} sends the results back to the sending lab.", "للطلب المحوَّل من معمل شريك تعيد القناة {{channel.LAB_NETWORK}} النتائج إلى المعمل المُرسِل.", "Pour une commande d'un laboratoire partenaire, le canal {{channel.LAB_NETWORK}} renvoie les résultats au laboratoire expéditeur.", "En un pedido de un laboratorio asociado, el canal {{channel.LAB_NETWORK}} devuelve los resultados al laboratorio remitente.") },
    { when: { not: { perm: "reports.release" } }, text: L("Without the release permission you can read the list and download the PDF, but {{order.release}} is hidden.", "بدون صلاحية التسليم تقرأ القائمة وتنزّل PDF لكن يختفي {{order.release}}.", "Sans la permission de diffusion, vous lisez la liste et téléchargez le PDF, mais {{order.release}} est masqué.", "Sin el permiso de entrega puede leer la lista y descargar el PDF, pero {{order.release}} está oculto.") },
    { when: { mode: "offline" }, text: L("No offline mode. Release needs the server to check consent and write the delivery record.", "لا يوجد وضع بدون اتصال. التسليم يحتاج الخادم للتحقق من الموافقة وكتابة سجل التسليم.", "Pas de mode hors connexion. La diffusion exige que le serveur vérifie le consentement et écrive l'enregistrement de remise.", "No hay modo sin conexión. La entrega necesita que el servidor verifique el consentimiento y escriba el registro de entrega.") },
  ],
  title: L("Release a signed report to the patient", "تسليم تقرير موقَّع للمريض", "Diffuser un rapport signé au patient", "Entregar al paciente un informe firmado"),
  outcome: L("Preview the signed PDF and release it on the channels the patient agreed to.", "تعاين ملف PDF الموقَّع وتسلّمه عبر القنوات التي وافق عليها المريض.", "Prévisualiser le PDF signé et le diffuser sur les canaux acceptés par le patient.", "Previsualizar el PDF firmado y entregarlo por los canales que aceptó el paciente."),
  who: L("Signatories and staff with release permission.", "الموقِّعون والموظفون الذين لديهم صلاحية التسليم.", "Les signataires et le personnel autorisé à diffuser.", "Firmantes y personal con permiso de entrega."),
  result: L("The report is released and the channel badges appear on the order.", "يُسلَّم التقرير وتظهر شارات القنوات في الطلب.", "Le rapport est diffusé et les badges de canal apparaissent sur la commande.", "El informe se entrega y las insignias de canal aparecen en el pedido."),
  prereq: [
    L("The report is signed and listed in {{release.signedNotReleased}}.", "التقرير موقَّع ومدرج في {{release.signedNotReleased}}.", "Le rapport est signé et figure dans {{release.signedNotReleased}}.", "El informe está firmado y figura en {{release.signedNotReleased}}."),
    L("Consent for at least one channel is recorded.", "موافقة على قناة واحدة على الأقل مسجلة.", "Le consentement pour au moins un canal est enregistré.", "Consta el consentimiento de al menos un canal."),
  ],
  confirm: [
    L("A message {{order.released}} appears and the row leaves the list.", "تظهر رسالة {{order.released}} ويخرج الصف من القائمة.", "Un message {{order.released}} apparaît et la ligne quitte la liste.", "Aparece el mensaje {{order.released}} y la fila sale de la lista."),
  ],
  undo: [
    L("A release cannot be taken back. Use the revocation guide to withdraw a wrong report, then sign a corrected version.", "لا يمكن استرجاع تقرير تم تسليمه. استخدم دليل السحب لسحب تقرير خاطئ ثم وقّع نسخة مصحَّحة.", "Une diffusion ne peut pas être reprise. Utilisez le guide de révocation pour retirer un rapport erroné, puis signez une version corrigée.", "Una entrega no se puede retirar. Use la guía de revocación para retirar un informe erróneo y luego firme una versión corregida."),
  ],
  errors: [
    { see: { key: "errors.CONSENT_REQUIRED" }, why: L("The patient has not agreed to that channel.", "المريض لم يوافق على هذه القناة.", "Le patient n'a pas accepté ce canal.", "El paciente no aceptó ese canal."), next: L("Pick an enabled channel or ask reception to record consent.", "اختر قناة مفعّلة أو اطلب من الاستقبال تسجيل الموافقة.", "Choisissez un canal actif ou demandez à l'accueil d'enregistrer le consentement.", "Elija un canal habilitado o pida a recepción que registre el consentimiento.") },
    { see: { key: "ux.preview.failed" }, why: L("The PDF could not be loaded.", "تعذر تحميل ملف PDF.", "Le PDF n'a pas pu être chargé.", "No se pudo cargar el PDF."), next: L("Close and reopen the window. Do not release a report you could not preview.", "أغلق النافذة وأعد فتحها. لا تسلّم تقريرًا لم تستطع معاينته.", "Fermez et rouvrez la fenêtre. Ne diffusez pas un rapport que vous n'avez pas pu prévisualiser.", "Cierre y reabra la ventana. No entregue un informe que no pudo previsualizar.") },
    { see: { key: "errors.REPORT_SUPERSEDED" }, why: L("A newer version exists.", "يوجد إصدار أحدث.", "Une version plus récente existe.", "Existe una versión más reciente."), next: L("Refresh and release the newest version.", "حدّث وسلّم أحدث إصدار.", "Actualisez et diffusez la version la plus récente.", "Actualice y entregue la versión más reciente.") },
    { ref: "noAccess" },
  ],
  faq: [
    { q: L("Why is a channel greyed?", "لماذا تظهر قناة باهتة؟", "Pourquoi un canal est-il grisé ?", "¿Por qué un canal aparece en gris?"), a: L("{{order.releaseNote}}", "{{order.releaseNote}}", "{{order.releaseNote}}", "{{order.releaseNote}}") },
  ],
});
