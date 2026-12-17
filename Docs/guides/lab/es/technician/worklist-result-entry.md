---
guideId: lab.technician.worklist-result-entry
taskId: lab.result.enter
persona: technician
product: lab
locale: es
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /worklist
deepLink: /worklist
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Capturar resultados en la lista de trabajo y entregarlos verificados

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Capturar o confirmar los resultados de las muestras en procesamiento y terminar con la validación técnica. La guía termina ahí: la validación médica y la firma corresponden a un firmante autorizado.

**A quién va dirigido:** Tecnólogos de laboratorio.

**Resultado:** Cada resultado muestra «Validado técnicamente» y pasa a la cola de validación médica del firmante.

## 2. Dónde empezar

- **Ruta:** Laboratorio › Lista de trabajo
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** Esta tarea está pensada para una pantalla de computadora. En el teléfono, pida a un colega en un puesto que la termine, o abra la misma dirección en una pantalla mayor.

## 3. Antes de empezar

- La muestra está en «En procesamiento». Si la lista dice «No hay muestras en procesamiento. Inicie el procesamiento en la recepción de muestras.», inicie primero el procesamiento en «Recepción de muestras».
- Una corrida de control de calidad aprobada cubre el instrumento hoy. «Los resultados están cubiertos por la última ejecución de control de calidad; un bloqueo de control de calidad abierto impide la validación y la liberación.»
- Permisos necesarios: `results.read`, `results.enter`, `results.tech_validate`
- Interruptores que deben estar activados: `lab.module`

## 4. Pasos

1. Abra «Lista de trabajo» en el menú lateral.
2. Elija el instrumento con el que trabaja en «Instrumento».
3. Elija su sección de banco, si trabaja solo en una en «Sección».
4. Seleccione «Por introducir». Muestra solo las muestras que esperan un valor. «Por confirmar» y «Por validar» muestran las otras colas.
5. Escriba el valor leído del instrumento o del impreso, en la fila del analito correcto en el campo «Valor».
6. Seleccione «Introducir».

## 5. Cuando su pantalla es distinta

- **Si un resultado manual espera su segunda captura y usted tiene el permiso results.second_entry** (después del paso 6): Escriba el mismo valor otra vez, escrito por otra persona en el campo «Volver a escribir el valor». La segunda persona inicia sesión con su propia cuenta. Luego pulse «Confirmar».
- **Si usted tiene el permiso results.tech_validate** (después del paso 6): Seleccione «Validación técnica».
- **Si usted tiene el permiso results.rerun** (después del paso 6): Seleccione «Repetir». Úselo solo cuando un valor deba medirse de nuevo. Indique el motivo en «Motivo».
- **Si un resultado no pasó la verificación delta** (después del paso 6): Revise «Revisar el control de variación»: un enlace «Revisar el control de variación» significa que el valor cambió mucho respecto al resultado previo del paciente; lleva a la pantalla de validación.
- **Si hay un bloqueo de control de calidad abierto:** Mientras haya un bloqueo de calidad abierto para el analito, la validación y la entrega son imposibles. Deténgase y avise al supervisor; vea la guía de controles de calidad.
- **Si el analito admite una lista de valores permitidos:** Para analitos con valores permitidos el campo es una lista: elija el valor, no escriba texto libre.
- **Si las interfaces de analizadores están activadas:** Con las interfaces de analizadores activadas, los resultados llegan solos. El botón «Ejecutar en el analizador simulado» es solo para practicar con valores simulados.
- **Si vista de solo lectura:** Sin el permiso de captura las filas no muestran el campo de valor. Solo puede leer la lista de trabajo.

## 6. Cómo saber que funcionó

- El valor aparece con su marca y una insignia de estado. Un resultado manual muestra «A la espera de la segunda entrada» hasta que la segunda persona lo confirme.
- Tras validar, un aviso indica cuántos resultados se validaron y la fila muestra «Validado técnicamente».

## 7. Corregir, cancelar o revertir

- Un valor erróneo aún no entregado no se edita: use «Repetir» con un motivo y el primer resultado se devuelve. Los resultados entregados los corrige un firmante, no se repiten.

## 8. Problemas frecuentes

- **Qué ve:** «Una persona distinta debe confirmar la entrada.»
  - **Causa probable:** La misma persona capturó el primer y el segundo valor.
  - **Siguiente paso seguro:** Pida a un colega que inicie sesión y vuelva a capturar el valor.
- **Qué ve:** «El valor reescrito no coincide. Revise la fuente.»
  - **Causa probable:** El segundo valor difiere del primero.
  - **Siguiente paso seguro:** Revise el impreso del instrumento y capture otra vez; no copie el primer valor.
- **Qué ve:** «Scan and start processing the specimen first.»
  - **Causa probable:** La muestra no está en procesamiento.
  - **Siguiente paso seguro:** Vaya a «Recepción de muestras», escanee e inicie el procesamiento.
- **Qué ve:** «Ese valor no está en la escala del analito»
  - **Causa probable:** El valor no está en la lista del analito.
  - **Siguiente paso seguro:** Elija uno de los valores ofrecidos.
- **Qué ve:** «Hay un bloqueo de control de calidad abierto para este analito e instrumento.»
  - **Causa probable:** Hay un bloqueo de control de calidad abierto para este analito e instrumento.
  - **Siguiente paso seguro:** Deje de validar. Avise al supervisor; solo quien tenga el permiso de liberar puede levantarlo tras una corrida aprobada.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Registrar una corrida de control de calidad y leer su resultado](../technician/quality-checks.md)
- [Revisar los resultados y validarlos médicamente](../approver/review-validation.md)
- [Recibir una muestra e iniciar su procesamiento](../technician/receive-specimen.md)

### Preguntas frecuentes

**¿Por qué no puedo validar de inmediato un resultado manual?**

Las capturas manuales necesitan que una segunda persona vuelva a capturar el valor (doble control) antes de la validación técnica.

**Última verificación:** 20a0d8a · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
