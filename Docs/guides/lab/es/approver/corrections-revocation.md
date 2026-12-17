---
guideId: lab.approver.corrections-revocation
taskId: lab.report.revoke
persona: approver
product: lab
locale: es
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /revocations
deepLink: /revocations
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Retirar un informe erróneo y firmar uno corregido

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Pedir la revocación de un informe firmado con un motivo, hacer que se decida según la regla de su laboratorio y firmar el informe corregido.

**A quién va dirigido:** Firmantes autorizados. La corrección de un resultado individual no tiene pantalla en esta aplicación; esta guía cubre la corrección a nivel de informe que sí existe.

**Resultado:** El informe erróneo queda marcado como retirado: su página pública de verificación lo muestra como revocado. Después se puede firmar un informe corregido.

## 2. Dónde empezar

- **Ruta:** Laboratorio › Revocaciones de informes
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** Esta tarea está pensada para una pantalla de computadora. En el teléfono, pida a un colega en un puesto que la termine, o abra la misma dirección en una pantalla mayor.

## 3. Antes de empezar

- El informe fue firmado. «Un informe firmado nunca se elimina. Revocarlo lo marca como retirado: la página pública de comprobación lo muestra entonces como revocado y se puede firmar un informe corregido.»
- Permisos necesarios: `reports.read`, `reports.sign`

## 4. Pasos

1. Abra «Revocaciones de informes» en el menú lateral.
2. Seleccione «Solicitar la revocación».
3. Escriba el número de pedido del informe equivocado y luego pulse «Buscar» en el campo «Buscar la orden».
4. Elija la versión del informe que se retirará en «Informe».
5. Elija «Paciente equivocado», «Documento equivocado», «Error administrativo» u «Otro» en «Tipo de motivo».
6. Escriba qué estaba mal, en una frase clara en el campo «Motivo».
7. Seleccione «Solicitar la revocación». Púlselo otra vez en la ventana de confirmación («¿Solicitar la revocación de este informe?»).

## 5. Cuando su pantalla es distinta

- **Si se aplica la regla de dos personas a la revocación** (después del paso 7): Seleccione «Aprobar». Lo hace otro firmante, no quien lo pidió. Después confirme con «Aprobar la revocación».
- **Si se aplica la regla de dos personas a la revocación** (después del paso 7): Seleccione «Rechazar». Úselo si el informe en realidad es correcto. El informe sigue vigente.
- **Si se aprobó la revocación** (después del paso 7): Seleccione «Firmar el informe». Abra «Liberación de resultados» o la página del pedido y firme el informe corregido como nueva versión.
- **Si se aplica la regla de dos personas a la revocación:** «Regla de dos personas: un firmante distinto debe aprobar cada revocación.» La solicitud queda «Pendiente» hasta que decida el segundo firmante; verá «Debe decidir un firmante distinto» junto a su solicitud.
- **Si pendiente de aprobación de otra persona:** Mientras una solicitud está pendiente, el informe sigue vigente y visible. No diga al paciente que fue retirado.
- **Si usted no tiene el permiso reports.sign:** Sin el permiso de firma la página es de solo lectura: ve las solicitudes pero no «Solicitar la revocación».

## 6. Cómo saber que funcionó

- Aparece el mensaje «Revocación solicitada.» y la solicitud aparece en la tabla con su estado.
- Tras la aprobación: «Informe revocado.»

## 7. Corregir, cancelar o revertir

- Antes de confirmar, pulse «Cancelar». Después de que el segundo firmante apruebe: «El informe se retira y su página pública de comprobación lo muestra como revocado. Esta acción no se puede deshacer: en su lugar hay que firmar un informe corregido.»

## 8. Problemas frecuentes

- **Qué ve:** «Ya se solicitó una revocación de este informe.»
  - **Causa probable:** Ya hay una revocación pendiente para este informe.
  - **Siguiente paso seguro:** Abra la solicitud existente en la tabla en lugar de crear otra.
- **Qué ve:** «Un firmante distinto debe aprobar esto.»
  - **Causa probable:** La regla de dos personas exige que decida otro firmante.
  - **Siguiente paso seguro:** Pida a otro firmante que abra esta página y decida.
- **Qué ve:** «Se requiere un motivo.»
  - **Causa probable:** El cuadro de motivo está vacío.
  - **Siguiente paso seguro:** Escriba el motivo y confirme.
- **Qué ve:** «Este informe ya está revocado.»
  - **Causa probable:** Este informe ya fue retirado.
  - **Siguiente paso seguro:** Firme la versión corregida desde la página del pedido.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Revisar un informe y firmarlo](../approver/authorize-sign.md)
- [Entregar al paciente un informe firmado](../approver/release-report.md)

### Preguntas frecuentes

**¿Se borra el informe erróneo?**

«Un informe firmado nunca se elimina. Revocarlo lo marca como retirado: la página pública de comprobación lo muestra entonces como revocado y se puede firmar un informe corregido.»

**Última verificación:** 20a0d8a · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
