import { L, guide, step } from "../../../../tools/guides/author.mjs";
export default guide({
  guideId: "lab.technician.reject-recollect", slug: "reject-recollect", taskId: "lab.specimen.reject", persona: "technician", module: "specimens", riskTier: "clinical",
  surfaces: ["apps/web/src/features/specimens/AccessioningPage.tsx", "apps/web/src/features/specimens/SpecimenPanel.tsx", "apps/web/src/features/preanalytics/StoragePage.tsx", "apps/web/src/components/AppShell.tsx"],
  route: "/accessioning", deepLink: "/accessioning", breadcrumb: ["nav.groups.lab", "nav.accessioning"],
  requires: { predicate: { allPerm: ["specimens.read", "specimens.reject"] } }, device: "web", mobile: "menu",
  related: ["lab.technician.receive-specimen", "lab.collector.collection-in-lab", "lab.reception.order-intake"],
  steps: [
    step("s1", "open", "nav.accessioning"),
    step("s2", "scan", "spec.scanOpen", L("the barcode on the tube", "الباركود على الأنبوب", "le code-barres du tube", "el código de barras del tubo")),
    step("s3", "click", "spec.open"),
    step("s4", "choose", "spec.reason", L("the reason that matches what you see, for example {{spec.reasons.HAEMOLYSED}}, {{spec.reasons.CLOTTED}} or {{spec.reasons.INSUFFICIENT_VOLUME}}", "السبب المطابق لما تراه مثل {{spec.reasons.HAEMOLYSED}} أو {{spec.reasons.CLOTTED}} أو {{spec.reasons.INSUFFICIENT_VOLUME}}", "le motif qui correspond à ce que vous voyez, par exemple {{spec.reasons.HAEMOLYSED}}, {{spec.reasons.CLOTTED}} ou {{spec.reasons.INSUFFICIENT_VOLUME}}", "el motivo que coincide con lo que ve, por ejemplo {{spec.reasons.HAEMOLYSED}}, {{spec.reasons.CLOTTED}} o {{spec.reasons.INSUFFICIENT_VOLUME}}")),
    step("s5", "click", "spec.reject", null, { api: ["POST specimens/:id/reject"] }),
    step("r1", "open", "nav.storage", null, { when: { perm: "specimens.reject" }, insertAfter: "s5" }),
    step("r2", "click", "sto.recollections", null, { when: { perm: "specimens.reject" }, insertAfter: "s5", note: L("Find the order. The status shows {{sto.recolStatus.REQUESTED}} until the patient is told.", "ابحث عن الطلب. تظهر الحالة {{sto.recolStatus.REQUESTED}} إلى أن يُبلَّغ المريض.", "Repérez la commande. Le statut reste {{sto.recolStatus.REQUESTED}} tant que le patient n'est pas informé.", "Busque el pedido. El estado es {{sto.recolStatus.REQUESTED}} hasta que se avise al paciente.") }),
    step("r3", "click", "sto.notifyAgain", null, { when: { perm: "specimens.reject" }, insertAfter: "s5", api: ["POST recollections/:id/notify"] }),
  ],
  branches: [
    { when: { not: { perm: "specimens.reject" } }, text: L("Without the rejection permission the reason list and the {{spec.reject}} button are hidden. Tell the supervisor which tube is unusable.", "بدون صلاحية الرفض تختفي قائمة الأسباب وزر {{spec.reject}}. أبلغ المشرف بالأنبوب غير الصالح.", "Sans la permission de rejet, la liste des motifs et le bouton {{spec.reject}} sont masqués. Signalez au superviseur le tube inutilisable.", "Sin el permiso de rechazo se ocultan la lista de motivos y el botón {{spec.reject}}. Avise al supervisor qué tubo es inservible.") },
    { when: { mode: "readOnly" }, text: L("A specimen that is {{status.STORED}} or already rejected cannot be rejected again; the reason list is not shown.", "العينة {{status.STORED}} أو المرفوضة سابقًا لا يمكن رفضها مرة أخرى؛ ولا تظهر قائمة الأسباب.", "Un prélèvement {{status.STORED}} ou déjà rejeté ne peut pas être rejeté de nouveau ; la liste des motifs n'est pas affichée.", "Una muestra {{status.STORED}} o ya rechazada no se puede rechazar otra vez; no se muestra la lista de motivos.") },
    { when: { state: "wrongPatientSuspected" }, text: L("If the tube may belong to a different patient, do not relabel or move it. Reject it and collect again ({{spec.reasons.MISLABELLED}}).", "إذا احتمل أن الأنبوب يخص مريضًا آخر فلا تعدّل ملصقه ولا تنقله. ارفضه واطلب سحبًا جديدًا ({{spec.reasons.MISLABELLED}}).", "Si le tube peut appartenir à un autre patient, ne le réétiquetez pas et ne le déplacez pas. Rejetez-le et prélevez à nouveau ({{spec.reasons.MISLABELLED}}).", "Si el tubo puede ser de otro paciente, no lo reetiquete ni lo mueva. Recházelo y vuelva a recolectar ({{spec.reasons.MISLABELLED}}).") },
  ],
  title: L("Reject a specimen and follow the recollection", "رفض عينة ومتابعة طلب السحب من جديد", "Rejeter un prélèvement et suivre le nouveau prélèvement", "Rechazar una muestra y seguir la nueva toma"),
  outcome: L("Reject an unusable tube with the right reason and check that a new collection was requested and the patient was told.", "ترفض أنبوبًا غير صالح مع السبب الصحيح، وتتأكد من طلب سحب جديد ومن إبلاغ المريض.", "Rejeter un tube inutilisable avec le bon motif et vérifier qu'un nouveau prélèvement a été demandé et que le patient a été informé.", "Rechazar un tubo inservible con el motivo correcto y comprobar que se pidió una nueva toma y que se avisó al paciente."),
  who: L("Technologists and anyone allowed to reject specimens.", "الفنيون وكل من يملك صلاحية رفض العينات.", "Les technologues et toute personne autorisée à rejeter des prélèvements.", "Tecnólogos y cualquier persona autorizada a rechazar muestras."),
  result: L("The specimen is {{status.REJECTED}}, the reason is recorded, and a recollection request appears in {{sto.recollections}}.", "تصبح العينة {{status.REJECTED}} ويُسجَّل السبب ويظهر طلب سحب جديد في {{sto.recollections}}.", "Le prélèvement est {{status.REJECTED}}, le motif est enregistré et une demande de nouveau prélèvement apparaît dans {{sto.recollections}}.", "La muestra queda {{status.REJECTED}}, se registra el motivo y aparece una solicitud en {{sto.recollections}}."),
  prereq: [
    L("You looked at the tube and found a real problem. Rejecting is recorded with your name.", "فحصت الأنبوب ووجدت مشكلة حقيقية. الرفض يُسجَّل باسمك.", "Vous avez examiné le tube et constaté un vrai problème. Le rejet est enregistré à votre nom.", "Examinó el tubo y encontró un problema real. El rechazo se registra con su nombre."),
  ],
  confirm: [
    L("The custody list shows {{spec.event.REJECTED}} with the reason you chose.", "تعرض سلسلة الحفظ {{spec.event.REJECTED}} مع السبب الذي اخترته.", "La liste de custodie affiche {{spec.event.REJECTED}} avec le motif choisi.", "La lista de custodia muestra {{spec.event.REJECTED}} con el motivo elegido."),
    L("The row in {{sto.recollections}} lists the order, the reason and the status.", "يعرض الصف في {{sto.recollections}} الطلب والسبب والحالة.", "La ligne dans {{sto.recollections}} indique la commande, le motif et le statut.", "La fila en {{sto.recollections}} muestra el pedido, el motivo y el estado."),
  ],
  undo: [
    L("A rejection cannot be undone. If it was a mistake, tell the supervisor; a new specimen is collected and the old record stays as history.", "لا يمكن التراجع عن الرفض. إذا كان خطأ فأبلغ المشرف؛ تُسحب عينة جديدة ويبقى السجل القديم كتاريخ.", "Un rejet ne peut pas être annulé. S'il s'agit d'une erreur, prévenez le superviseur ; un nouveau prélèvement est effectué et l'ancien reste dans l'historique.", "Un rechazo no se puede deshacer. Si fue un error, avise al supervisor; se toma una muestra nueva y el registro anterior queda como historial."),
    L("A patient who was not reached can be notified again with {{sto.notifyAgain}}.", "يمكن إبلاغ مريض لم يُتح الوصول إليه مرة أخرى بـ {{sto.notifyAgain}}.", "Un patient non joint peut être informé de nouveau avec {{sto.notifyAgain}}.", "Un paciente al que no se pudo avisar puede ser notificado otra vez con {{sto.notifyAgain}}."),
  ],
  errors: [
    { see: { key: "errors.ILLEGAL_SPECIMEN_TRANSITION" }, why: L("The specimen is in a state that cannot be rejected.", "العينة في حالة لا يمكن رفضها فيها.", "Le prélèvement est dans un état où il ne peut pas être rejeté.", "La muestra está en un estado en el que no se puede rechazar."), next: L("Refresh and read its status.", "حدّث الصفحة واقرأ حالتها.", "Actualisez et lisez son statut.", "Actualice y lea su estado.") },
    { see: { key: "errors.FORBIDDEN" }, why: L("Your role cannot reject specimens.", "دورك لا يسمح برفض العينات.", "Votre rôle ne permet pas de rejeter des prélèvements.", "Su rol no permite rechazar muestras."), next: L("Tell the supervisor; do not try another account.", "أبلغ المشرف ولا تجرّب حسابًا آخر.", "Prévenez le superviseur ; n'essayez pas un autre compte.", "Avise al supervisor; no pruebe otra cuenta.") },
    { ref: "noAccess" },
  ],
  faq: [
    { q: L("Which reason do I pick if none fits?", "أي سبب أختار إذا لم يناسب أي منها؟", "Quel motif choisir si aucun ne convient ?", "¿Qué motivo elijo si ninguno encaja?"), a: L("Pick {{spec.reasons.OTHER}} and tell the supervisor what you saw.", "اختر {{spec.reasons.OTHER}} وأخبر المشرف بما رأيته.", "Choisissez {{spec.reasons.OTHER}} et dites au superviseur ce que vous avez vu.", "Elija {{spec.reasons.OTHER}} y cuente al supervisor lo que vio.") },
  ],
});
