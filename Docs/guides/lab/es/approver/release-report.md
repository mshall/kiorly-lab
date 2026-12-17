---
guideId: lab.approver.release-report
taskId: lab.report.release
persona: approver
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

# Entregar al paciente un informe firmado

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Previsualizar el PDF firmado y entregarlo por los canales que aceptó el paciente.

**A quién va dirigido:** Firmantes y personal con permiso de entrega.

**Resultado:** El informe se entrega y las insignias de canal aparecen en el pedido.

## 2. Dónde empezar

- **Ruta:** Laboratorio › Liberación de resultados
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** Esta tarea está pensada para una pantalla de computadora. En el teléfono, pida a un colega en un puesto que la termine, o abra la misma dirección en una pantalla mayor.

## 3. Antes de empezar

- El informe está firmado y figura en «Firmado, pendiente de liberación».
- Consta el consentimiento de al menos un canal.
- Permisos necesarios: `reports.read`, `reports.release`

## 4. Pasos

1. Abra «Liberación de resultados» en el menú lateral.
2. Revise «Firmado, pendiente de liberación»: busque el pedido; las insignias muestran los canales consentidos, o «No consent».
3. Seleccione «Liberar».
4. En «Vista previa del informe»: revise la vista previa del PDF a la izquierda; use «Descargar PDF» para obtener una copia.
5. En «Liberar el informe»: marque solo los canales que necesita; un canal en gris no tiene consentimiento.
6. Seleccione «Liberar».

## 5. Cuando su pantalla es distinta

- **Si no (el paciente consintió al menos un canal):** Con «No consent» todos los canales aparecen en gris y «Liberar» sigue deshabilitado. Pida a recepción que registre el consentimiento del paciente en el pedido. No se puede entregar sin consentimiento.
- **Si el pedido viene de un laboratorio asociado:** En un pedido de un laboratorio asociado, el canal «Laboratorio remitente (derivación)» devuelve los resultados al laboratorio remitente.
- **Si usted no tiene el permiso reports.release:** Sin el permiso de entrega puede leer la lista y descargar el PDF, pero «Liberar» está oculto.
- **Si sin conexión:** No hay modo sin conexión. La entrega necesita que el servidor verifique el consentimiento y escriba el registro de entrega.

## 6. Cómo saber que funcionó

- Aparece el mensaje «Informe liberado» y la fila sale de la lista.

## 7. Corregir, cancelar o revertir

- Una entrega no se puede retirar. Use la guía de revocación para retirar un informe erróneo y luego firme una versión corregida.

## 8. Problemas frecuentes

- **Qué ve:** «The patient has not consented to that channel.»
  - **Causa probable:** El paciente no aceptó ese canal.
  - **Siguiente paso seguro:** Elija un canal habilitado o pida a recepción que registre el consentimiento.
- **Qué ve:** «No se pudo cargar la vista previa del informe.»
  - **Causa probable:** No se pudo cargar el PDF.
  - **Siguiente paso seguro:** Cierre y reabra la ventana. No entregue un informe que no pudo previsualizar.
- **Qué ve:** «Existe una versión más reciente del informe.»
  - **Causa probable:** Existe una versión más reciente.
  - **Siguiente paso seguro:** Actualice y entregue la versión más reciente.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Revisar un informe y firmarlo](../approver/authorize-sign.md)
- [Entregar un informe firmado y revisar su estado de entrega](../reception/delivery-status.md)
- [Retirar un informe erróneo y firmar uno corregido](../approver/corrections-revocation.md)

### Preguntas frecuentes

**¿Por qué un canal aparece en gris?**

«Solo se pueden seleccionar los canales que el paciente ha aceptado.»

**Última verificación:** 20a0d8a · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
