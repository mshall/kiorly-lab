import { L, guide, step } from "../../../../tools/guides/author.mjs";
export default guide({
  guideId: "lab.collector.transport", slug: "transport", taskId: "lab.specimen.transport", persona: "collector", module: "specimens", riskTier: "clinical",
  surfaces: ["apps/web/src/features/specimens/AccessioningPage.tsx", "apps/web/src/features/specimens/SpecimenPanel.tsx", "apps/web/src/components/AppShell.tsx"],
  route: "/accessioning", deepLink: "/accessioning", breadcrumb: ["nav.groups.lab", "nav.accessioning"],
  requires: { predicate: { allPerm: ["specimens.read", "specimens.collect"] } }, device: "web", mobile: "menu",
  related: ["lab.collector.collection-in-lab", "lab.technician.receive-specimen", "lab.technician.transport-manifests"],
  steps: [
    step("s1", "open", "nav.accessioning"),
    step("s2", "scan", "spec.scanOpen", L("the barcode on the collected tube", "الباركود على الأنبوب المسحوب", "le code-barres du tube prélevé", "el código de barras del tubo recolectado")),
    step("s3", "click", "spec.open"),
    step("s4", "scan", "spec.scanLabel", L("the same tube label again", "ملصق الأنبوب نفسه مرة أخرى", "la même étiquette de tube à nouveau", "la misma etiqueta del tubo otra vez")),
    step("s5", "enter", "spec.temperature", L("the transport temperature in °C if your procedure asks for it", "درجة حرارة النقل بالمئوية إن كان الإجراء يطلبها", "la température de transport en °C si votre procédure l'exige", "la temperatura de transporte en °C si su procedimiento lo pide")),
    step("s6", "click", "spec.action.transport", null, { api: ["POST specimens/:id/transport"] }),
  ],
  branches: [
    { when: { not: { perm: "specimens.collect" } }, text: L("Without the collect permission the {{spec.action.transport}} button does not appear.", "بدون صلاحية السحب لا يظهر زر {{spec.action.transport}}.", "Sans la permission de prélèvement, le bouton {{spec.action.transport}} n'apparaît pas.", "Sin el permiso de recolección no aparece el botón {{spec.action.transport}}.") },
    { when: { perm: "manifests.manage" }, text: L("Shipping several specimens to another branch or a referral lab is done with a manifest, not with this button. See the linked technician guide.", "شحن عدة عينات إلى فرع آخر أو معمل محوَّل إليه يتم عبر بيان نقل وليس بهذا الزر. راجع دليل الفني المرتبط.", "L'envoi de plusieurs prélèvements vers une autre agence ou un laboratoire de référence passe par un manifeste, pas par ce bouton. Voir le guide technicien lié.", "El envío de varias muestras a otra sucursal o a un laboratorio de referencia se hace con un manifiesto, no con este botón. Vea la guía de técnico relacionada.") },
    { when: { mode: "offline" }, text: L("No offline mode here. Keep the tube cold or as your procedure says, and record the transport once the connection is back.", "لا يوجد وضع بدون اتصال هنا. احفظ الأنبوب كما يقتضي الإجراء وسجّل النقل عند عودة الاتصال.", "Pas de mode hors connexion ici. Conservez le tube comme l'exige votre procédure et enregistrez le transport au retour de la connexion.", "Aquí no hay modo sin conexión. Conserve el tubo como indica su procedimiento y registre el transporte al volver la conexión.") },
  ],
  title: L("Hand a collected specimen over for transport", "تسليم عينة مسحوبة للنقل", "Remettre un prélèvement pour son transport", "Entregar una muestra recolectada para su transporte"),
  outcome: L("Record that a collected tube has left your hands and is on its way to the bench or another place.", "تسجّل أن الأنبوب المسحوب خرج من يدك وهو في الطريق إلى المعمل أو مكان آخر.", "Enregistrer qu'un tube prélevé a quitté vos mains et est en route vers la paillasse ou un autre lieu.", "Registrar que un tubo recolectado salió de sus manos y va hacia el banco u otro lugar."),
  who: L("Collectors and phlebotomists.", "أخصائيو السحب والمحصّلون.", "Les préleveurs et collecteurs.", "Flebotomistas y recolectores."),
  result: L("The specimen shows {{spec.event.TRANSPORT_STARTED}} in its chain of custody.", "تعرض العينة {{spec.event.TRANSPORT_STARTED}} في سلسلة الحفظ.", "Le prélèvement affiche {{spec.event.TRANSPORT_STARTED}} dans sa chaîne de custodie.", "La muestra muestra {{spec.event.TRANSPORT_STARTED}} en su cadena de custodia."),
  prereq: [
    L("The specimen status is {{status.COLLECTED}}.", "حالة العينة {{status.COLLECTED}}.", "Le statut du prélèvement est {{status.COLLECTED}}.", "El estado de la muestra es {{status.COLLECTED}}."),
  ],
  confirm: [
    L("The status becomes {{status.IN_TRANSIT}}.", "تصبح الحالة {{status.IN_TRANSIT}}.", "Le statut devient {{status.IN_TRANSIT}}.", "El estado pasa a {{status.IN_TRANSIT}}."),
    L("The receiving person now sees {{spec.action.receive}}.", "يرى المستلم الآن الزر {{spec.action.receive}}.", "La personne qui réceptionne voit maintenant {{spec.action.receive}}.", "La persona que recibe ve ahora {{spec.action.receive}}."),
  ],
  undo: [
    L("A transport record cannot be removed. If the tube was not actually handed over, tell the supervisor so the history can be explained in a note.", "لا يمكن حذف سجل النقل. إذا لم يُسلَّم الأنبوب فعلًا فأخبر المشرف ليُوضَّح الأمر في ملاحظة.", "Un enregistrement de transport ne peut pas être retiré. Si le tube n'a pas réellement été remis, prévenez le superviseur afin d'expliquer l'historique par une note.", "Un registro de transporte no se puede quitar. Si el tubo en realidad no se entregó, avise al supervisor para explicar el historial con una nota."),
  ],
  errors: [
    { see: { key: "errors.LABEL_MISMATCH" }, why: L("The scanned label is not this specimen's.", "الملصق الذي مسحته ليس لهذه العينة.", "L'étiquette scannée n'est pas celle de ce prélèvement.", "La etiqueta escaneada no es de esta muestra."), next: L("Stop and compare the tube with the specimen on screen.", "توقف وقارن الأنبوب بالعينة على الشاشة.", "Arrêtez et comparez le tube avec le prélèvement affiché.", "Deténgase y compare el tubo con la muestra en pantalla.") },
    { see: { key: "errors.ILLEGAL_SPECIMEN_TRANSITION" }, why: L("The specimen is not in the collected state.", "العينة ليست في حالة «مسحوبة».", "Le prélèvement n'est pas à l'état collecté.", "La muestra no está en estado recolectada."), next: L("Refresh and read the status first.", "حدّث الصفحة واقرأ الحالة أولًا.", "Actualisez et lisez d'abord le statut.", "Actualice y lea primero el estado.") },
    { ref: "noAccess" },
  ],
  faq: [
    { q: L("Who records that the tube arrived?", "من يسجّل وصول الأنبوب؟", "Qui enregistre l'arrivée du tube ?", "¿Quién registra que el tubo llegó?"), a: L("The technician, with {{spec.action.receive}}. See the linked guide.", "الفني، بالزر {{spec.action.receive}}. راجع الدليل المرتبط.", "Le technicien, avec {{spec.action.receive}}. Voir le guide lié.", "El técnico, con {{spec.action.receive}}. Vea la guía relacionada.") },
  ],
});
