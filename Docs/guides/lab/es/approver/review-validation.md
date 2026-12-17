---
guideId: lab.approver.review-validation
taskId: lab.result.medical-validate
persona: approver
product: lab
locale: es
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /validation
deepLink: /validation
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Revisar los resultados y validarlos médicamente

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Leer los resultados validados técnicamente y darles la validación médica, que es el paso previo a la firma.

**A quién va dirigido:** Firmantes autorizados con licencia vigente.

**Resultado:** Los resultados muestran «Validado» y el pedido queda listo para firmar.

## 2. Dónde empezar

- **Ruta:** Laboratorio › Validación
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** Esta tarea está pensada para una pantalla de computadora. En el teléfono, pida a un colega en un puesto que la termine, o abra la misma dirección en una pantalla mayor.

## 3. Antes de empezar

- Los resultados están validados técnicamente y aparecen en la pestaña «Validación médica».
- Su número de licencia está registrado y no ha vencido.
- Permisos necesarios: `results.read`, `results.medical_validate`

## 4. Pasos

1. Abra «Validación» en el menú lateral.
2. Seleccione «Validación médica».
3. Revise «Validación médica»: las filas muestran el pedido, el paciente, el analito, el valor con su marca, el rango de referencia y la insignia de origen; una fila roja es crítica.
4. Marque «N de … seleccionado(s)». Marque las casillas de los resultados que revisó, o la casilla superior para seleccionarlos todos.
5. Seleccione «Validar médicamente (N)».

## 5. Cuando su pantalla es distinta

- **Si está en la página del pedido** (después del paso 5): Seleccione «Validación médica». Alternativa: abra el pedido desde su número y use este botón para validar de una vez todos sus resultados validados técnicamente.
- **Si usted no tiene el permiso results.medical_validate:** Sin el permiso de firmante la página muestra «La validación médica requiere un firmante autorizado con número de licencia registrado.» y ningún botón de validar.
- **Si hay un bloqueo de control de calidad abierto:** Los resultados bajo un bloqueo de calidad abierto no se pueden validar. Abra «Control de calidad», lea el bloqueo y pida a quien pueda levantarlo. «Para levantar un bloqueo se necesitan una ejecución aprobada documentada y una firma de validación.»
- **Si un resultado es crítico:** Un valor crítico se señala en el encabezado («… critical value(s) in this queue»). Reconocerlo es una acción aparte en «Critical values».
- **Si pendiente de aprobación de otra persona:** Un resultado manual sin segunda captura muestra «A la espera de la segunda entrada»; no se puede seleccionar hasta que una segunda persona lo confirme.

## 6. Cómo saber que funcionó

- Un mensaje indica cuántos resultados se validaron y cuántos se rechazaron («… validado(s), … rechazado(s)»).
- La lista ya no muestra las filas validadas.

## 7. Corregir, cancelar o revertir

- La validación médica no se puede deshacer desde esta pantalla. Si un resultado validado es erróneo, avise al tecnólogo y no firme: la corrección sigue el procedimiento del laboratorio.

## 8. Problemas frecuentes

- **Qué ve:** «Solo un firmante con una licencia vigente puede hacerlo.»
  - **Causa probable:** Su licencia de firmante falta o venció.
  - **Siguiente paso seguro:** Pida al propietario del laboratorio que registre la licencia renovada en la configuración del personal. No valide con la cuenta de otra persona.
- **Qué ve:** «El control de calidad bloquea este informe.»
  - **Causa probable:** El control de calidad bloquea estos resultados.
  - **Siguiente paso seguro:** Espere a que se levante el bloqueo con una corrida aprobada.
- **Qué ve:** «Cambio importante respecto al resultado anterior: revíselo y acéptelo.»
  - **Causa probable:** Un cambio grande respecto al resultado previo aún no fue revisado por el tecnólogo.
  - **Siguiente paso seguro:** Devuélvalo al tecnólogo para que lo revise y lo reconozca.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Capturar resultados en la lista de trabajo y entregarlos verificados](../technician/worklist-result-entry.md)
- [Revisar un informe y firmarlo](../approver/authorize-sign.md)
- [Entregar al paciente un informe firmado](../approver/release-report.md)

### Preguntas frecuentes

**¿Puedo validar una parte del pedido?**

Sí. Marque solo los resultados que revisó. El pedido no se puede firmar hasta que todos los resultados estén validados.

**Última verificación:** 4c12c28 · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
