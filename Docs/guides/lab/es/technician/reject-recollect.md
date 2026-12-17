---
guideId: lab.technician.reject-recollect
taskId: lab.specimen.reject
persona: technician
product: lab
locale: es
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /accessioning
deepLink: /accessioning
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Rechazar una muestra y seguir la nueva toma

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Rechazar un tubo inservible con el motivo correcto y comprobar que se pidió una nueva toma y que se avisó al paciente.

**A quién va dirigido:** Tecnólogos y cualquier persona autorizada a rechazar muestras.

**Resultado:** La muestra queda «Rechazada», se registra el motivo y aparece una solicitud en «Nuevas tomas de muestras».

## 2. Dónde empezar

- **Ruta:** Laboratorio › Recepción de muestras
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** En una pantalla estrecha, abra el botón de menú de la parte superior izquierda para ver el menú lateral.

## 3. Antes de empezar

- Examinó el tubo y encontró un problema real. El rechazo se registra con su nombre.
- Permisos necesarios: `specimens.read`, `specimens.reject`

## 4. Pasos

1. Abra «Recepción de muestras» en el menú lateral.
2. Escanee el código de barras del tubo en el campo «Escanee o escriba un código de barras», o escríbalo.
3. Seleccione «Abrir».
4. Elija el motivo que coincide con lo que ve, por ejemplo «Hemolizada», «Coagulada» o «Volumen insuficiente» en «Motivo».
5. Seleccione «Rechazar».

## 5. Cuando su pantalla es distinta

- **Si usted tiene el permiso specimens.reject** (después del paso 5): Abra «Almacenamiento y transporte» en el menú lateral.
- **Si usted tiene el permiso specimens.reject** (después del paso 5): Seleccione «Nuevas tomas de muestras». Busque el pedido. El estado es «Solicitada» hasta que se avise al paciente.
- **Si usted tiene el permiso specimens.reject** (después del paso 5): Seleccione «Notificar de nuevo».
- **Si usted no tiene el permiso specimens.reject:** Sin el permiso de rechazo se ocultan la lista de motivos y el botón «Rechazar». Avise al supervisor qué tubo es inservible.
- **Si vista de solo lectura:** Una muestra «Almacenada» o ya rechazada no se puede rechazar otra vez; no se muestra la lista de motivos.
- **Si el tubo puede ser de otro paciente:** Si el tubo puede ser de otro paciente, no lo reetiquete ni lo mueva. Recházelo y vuelva a recolectar («Mal etiquetada»).

## 6. Cómo saber que funcionó

- La lista de custodia muestra «Rechazada» con el motivo elegido.
- La fila en «Nuevas tomas de muestras» muestra el pedido, el motivo y el estado.

## 7. Corregir, cancelar o revertir

- Un rechazo no se puede deshacer. Si fue un error, avise al supervisor; se toma una muestra nueva y el registro anterior queda como historial.
- Un paciente al que no se pudo avisar puede ser notificado otra vez con «Notificar de nuevo».

## 8. Problemas frecuentes

- **Qué ve:** «That step is not allowed from the current specimen state.»
  - **Causa probable:** La muestra está en un estado en el que no se puede rechazar.
  - **Siguiente paso seguro:** Actualice y lea su estado.
- **Qué ve:** «No tiene permiso para esta acción.»
  - **Causa probable:** Su rol no permite rechazar muestras.
  - **Siguiente paso seguro:** Avise al supervisor; no pruebe otra cuenta.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Recibir una muestra e iniciar su procesamiento](../technician/receive-specimen.md)
- [Identificar al paciente y tomar una muestra en el laboratorio](../collector/collection-in-lab.md)
- [Registrar un nuevo pedido de análisis](../reception/order-intake.md)

### Preguntas frecuentes

**¿Qué motivo elijo si ninguno encaja?**

Elija «Otro» y cuente al supervisor lo que vio.

**Última verificación:** 20a0d8a · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
