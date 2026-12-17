---
guideId: lab.reception.delivery-status
taskId: lab.report.delivery
persona: reception
product: lab
locale: es
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /release
deepLink: /release
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Entregar un informe firmado y revisar su estado de entrega

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Entregar un informe firmado al paciente o al médico por un canal que aceptó el paciente y ver qué canales se usaron.

**A quién va dirigido:** El personal de recepción con permiso de entrega. La firma la hace un firmante autorizado, no aquí.

**Resultado:** El informe se entrega por el canal elegido y la insignia del canal aparece bajo la versión del informe.

## 2. Dónde empezar

- **Ruta:** Laboratorio › Liberación de resultados
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** En una pantalla estrecha, abra el botón de menú de la parte superior izquierda para ver el menú lateral.

## 3. Antes de empezar

- El informe ya está firmado y aparece en «Firmado, pendiente de liberación».
- El consentimiento del paciente para al menos un canal consta en el pedido.
- Permisos necesarios: `reports.read`, `reports.release`

## 4. Pasos

1. Abra «Liberación de resultados» en el menú lateral.
2. Revise «Firmado, pendiente de liberación»: busque el número de pedido; las insignias debajo muestran los canales que aceptó el paciente.
3. Seleccione «Liberar». Solo se pueden marcar los canales que aceptó el paciente.
4. En «Liberar el informe»: marque el canal que va a usar, por ejemplo «Informe impreso».
5. Seleccione «Liberar».

## 5. Cuando su pantalla es distinta

- **Si usted tiene el permiso reports.deliver** (después del paso 5): Revise «Informes»: abra el pedido desde su número para ver las versiones del informe y las insignias de canal.
- **Si usted tiene el permiso reports.deliver** (después del paso 5): Seleccione «Enviar el enlace». Elija «Paciente» o «Médico remitente» y pulse «Enviar». Solo se envía un enlace seguro, nunca los valores de los resultados.
- **Si no (el paciente consintió al menos un canal):** Una insignia «No consent» significa que no hay ningún canal disponible. Abra el pedido, marque los canales que aceptó el paciente en «Result-sharing consent», pulse «Guardar» y vuelva. No marque por el paciente sin preguntarle.
- **Si el pedido viene de un laboratorio asociado:** En un pedido remitido por un laboratorio asociado está disponible el canal «Laboratorio remitente (derivación)», que devuelve los resultados al laboratorio remitente.
- **Si usted no tiene el permiso reports.release:** Ve la cola, pero el botón «Liberar» está oculto. Pida ayuda a un colega que pueda entregar.

## 6. Cómo saber que funcionó

- Aparece el mensaje «Informe liberado» y el pedido sale de la lista de espera.
- En la página del pedido, bajo «Informes», aparece la insignia del canal junto a la última versión.

## 7. Corregir, cancelar o revertir

- Recepción no puede retirar un informe entregado. Si llegó a la persona equivocada o tiene un error, avise a un firmante: puede pedir una revocación (vea la guía relacionada) y firmar una versión corregida.
- Un mensaje fallido se puede reenviar con «Enviar el enlace».

## 8. Problemas frecuentes

- **Qué ve:** «The patient has not consented to that channel.»
  - **Causa probable:** El paciente no aceptó ese canal.
  - **Siguiente paso seguro:** Elija un canal habilitado o registre antes el consentimiento del paciente en el pedido.
- **Qué ve:** «Existe una versión más reciente del informe.»
  - **Causa probable:** Existe una versión más reciente del informe.
  - **Siguiente paso seguro:** Actualice y entregue solo la versión más reciente.
- **Qué ve:** «La orden no tiene remitente en el directorio»
  - **Causa probable:** Se eligió «Médico remitente» pero el pedido no tiene remitente en el directorio.
  - **Siguiente paso seguro:** Elija «Paciente» o edite el pedido para añadir al remitente.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Entregar al paciente un informe firmado](../approver/release-report.md)
- [Registrar un nuevo pedido de análisis](../reception/order-intake.md)

### Preguntas frecuentes

**¿Puedo enviar los valores de los resultados por mensaje?**

No. El mensaje solo lleva un enlace seguro al informe.

**Última verificación:** 20a0d8a · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
