---
guideId: lab.technician.quality-checks
taskId: lab.qc.run
persona: technician
product: lab
locale: es
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /qc
deepLink: /qc
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Registrar una corrida de control de calidad y leer su resultado

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Registrar el valor de control de un instrumento y ver si aprobó, advirtió o falló. Levantar un bloqueo es un paso aparte para quien tenga ese permiso.

**A quién va dirigido:** Tecnólogos que corren controles. Supervisores y firmantes también pueden levantar bloqueos.

**Resultado:** La corrida se guarda con su resultado y, si falla, se abre un bloqueo: ningún resultado puede validarse ni entregarse bajo él.

## 2. Dónde empezar

- **Ruta:** Calidad e inventario › Control de calidad
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** Esta tarea está pensada para una pantalla de computadora. En el teléfono, pida a un colega en un puesto que la termine, o abra la misma dirección en una pantalla mayor.

## 3. Antes de empezar

- Corrió el control en el instrumento y tiene el número.
- Permisos necesarios: `qc.read`, `qc.run`

## 4. Pasos

1. Abra «Control de calidad» en el menú lateral.
2. Seleccione «Levey-Jennings».
3. Elija el instrumento que corrió el control en «Instrumento».
4. Elija el material de control y el nivel que corrió en «Material de control».
5. Escriba el valor del control leído del instrumento en el campo «Valor».
6. Seleccione «Registrar control de calidad».
7. Revise «Bloqueos de control de calidad»: la tarjeta de resultado: «QC passed», «QC warning» o «QC rejected». Tras un fallo se abre un bloqueo y los resultados no entregados vuelven a repetirse.

## 5. Cuando su pantalla es distinta

- **Si usted tiene el permiso qc.clear_block** (después del paso 7): Seleccione «Levantar el bloqueo».
- **Si usted tiene el permiso qc.clear_block** (después del paso 7): Elija una corrida aprobada más reciente del mismo instrumento y analito en «Ejecución de levantamiento (aprobada)».
- **Si usted tiene el permiso qc.clear_block** (después del paso 7): Escriba la acción correctiva (al menos 10 caracteres) en el campo «Acción correctiva».
- **Si usted no tiene el permiso qc.clear_block:** Usted registra la corrida y ve los bloqueos, pero no puede levantar uno. Pase el caso a un supervisor o firmante con el permiso de liberar: indique el instrumento, el analito y la regla mostrada. La guía termina ahí.
- **Si la última corrida de control de calidad falló:** Tras una corrida rechazada no valide resultados de ese analito en ese instrumento. «Para levantar un bloqueo se necesitan una ejecución aprobada documentada y una firma de validación.»
- **Si vista de solo lectura:** Sin el permiso de corrida se ocultan el campo de valor y «Registrar control de calidad» y solo puede leer los gráficos.

## 6. Cómo saber que funcionó

- Aparece una línea nueva en la tabla de corridas con la hora, el valor, la puntuación z y el estado.
- El gráfico añade un punto; una corrida rechazada pone la tarjeta en rojo y muestra la regla que se activó.

## 7. Corregir, cancelar o revertir

- Una corrida registrada forma parte del registro permanente de calidad y no se puede editar ni borrar. Si escribió un valor equivocado, avise al supervisor y vuelva a correr el control.

## 8. Problemas frecuentes

- **Qué ve:** «Este lote de control de calidad está retirado»
  - **Causa probable:** El lote de control elegido está retirado.
  - **Siguiente paso seguro:** Elija el lote actual en «Material de control».
- **Qué ve:** «La ejecución de levantamiento no fue aprobada.»
  - **Causa probable:** La corrida elegida para levantar el bloqueo no aprobó.
  - **Siguiente paso seguro:** Registre primero una nueva corrida y luego levante el bloqueo.
- **Qué ve:** «Documente la acción correctiva (mínimo 10 caracteres).»
  - **Causa probable:** La nota de acción correctiva es demasiado corta.
  - **Siguiente paso seguro:** Escriba al menos 10 caracteres que describan lo que hizo.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Capturar resultados en la lista de trabajo y entregarlos verificados](../technician/worklist-result-entry.md)
- [Revisar los resultados y validarlos médicamente](../approver/review-validation.md)

### Preguntas frecuentes

**¿Son definitivas las reglas de control de calidad en pantalla?**

La pantalla indica que el conjunto de reglas y la política de advertencias esperan la aprobación del patólogo. Mientras tanto siga el procedimiento de su laboratorio.

**Última verificación:** 20a0d8a · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
