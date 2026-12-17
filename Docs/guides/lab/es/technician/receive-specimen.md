---
guideId: lab.technician.receive-specimen
taskId: lab.specimen.receive
persona: technician
product: lab
locale: es
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /accessioning
deepLink: /accessioning
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Recibir una muestra e iniciar su procesamiento

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Confirmar que el tubo que tiene en la mano es la muestra de la pantalla, registrar su llegada e iniciar el procesamiento.

**A quién va dirigido:** Tecnólogos de laboratorio.

**Resultado:** La muestra muestra «Recibida» y «Procesamiento iniciado» y aparece en la lista de trabajo.

## 2. Dónde empezar

- **Ruta:** Laboratorio › Recepción de muestras
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** En una pantalla estrecha, abra el botón de menú de la parte superior izquierda para ver el menú lateral.

## 3. Antes de empezar

- La muestra fue recolectada y, si viene de otro lugar, está «En tránsito» o «Tomada».
- Tiene el tubo y su etiqueta delante.
- Permisos necesarios: `specimens.read`, `specimens.receive`, `specimens.process`

## 4. Pasos

1. Abra «Recepción de muestras» en el menú lateral.
2. Escanee el código de barras del tubo que acaba de llegar en el campo «Escanee o escriba un código de barras», o escríbalo.
3. Seleccione «Abrir».
4. Escanee la etiqueta del tubo otra vez; debe coincidir con la muestra en pantalla en el campo «Escanee la etiqueta de la muestra», o escríbalo.
5. Escriba la temperatura de llegada en °C si su procedimiento lo pide en el campo «Temperatura (°C)».
6. Seleccione «Recibir».
7. Escanee la etiqueta una vez más en el campo «Escanee la etiqueta de la muestra», o escríbalo.
8. Seleccione «Iniciar el procesamiento».

## 5. Cuando su pantalla es distinta

- **Si las pruebas necesitan más de una alícuota** (después del paso 8): Escriba el número de alícuotas (1 a 20) y luego pulse «Crear alícuotas» en el campo «Alícuotas».
- **Si se rechazó una muestra:** Si el tubo gotea, está coagulado o no tiene etiqueta, no lo reciba. Use la guía de rechazo.
- **Si usted no tiene el permiso specimens.process:** Sin el permiso de procesamiento puede recibir, pero no aparece «Iniciar el procesamiento».
- **Si sin conexión:** No hay modo sin conexión. Deje el tubo en su lugar y regístrelo al volver la conexión; la hora registrada es la de pulsar el botón.

## 6. Cómo saber que funcionó

- El estado cambia a «Recibida» y luego a «En procesamiento».
- La lista de custodia gana una línea por paso con la hora y su nombre.

## 7. Corregir, cancelar o revertir

- Las líneas de custodia no se editan. Si recibió el tubo equivocado, avise al supervisor; un código u orden erróneos solo se corrigen en «Specimen exceptions» con un testigo.

## 8. Problemas frecuentes

- **Qué ve:** «La etiqueta escaneada no coincide con esta muestra. El procesamiento está bloqueado.»
  - **Causa probable:** La etiqueta escaneada no coincide con esta muestra.
  - **Siguiente paso seguro:** El procesamiento se bloquea a propósito. Compare el tubo con el pedido y escanee el correcto.
- **Qué ve:** «That step is not allowed from the current specimen state.»
  - **Causa probable:** Ese paso no está permitido desde el estado actual.
  - **Siguiente paso seguro:** Actualice y use los botones que ofrece ahora el panel.
- **Qué ve:** «No queda suficiente volumen de muestra»
  - **Causa probable:** Las alícuotas necesitan más volumen del que queda.
  - **Siguiente paso seguro:** Haga menos alícuotas. Si el volumen no alcanza para las pruebas, use la guía de rechazo.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Entregar una muestra recolectada para su transporte](../collector/transport.md)
- [Rechazar una muestra y seguir la nueva toma](../technician/reject-recollect.md)
- [Capturar resultados en la lista de trabajo y entregarlos verificados](../technician/worklist-result-entry.md)

### Preguntas frecuentes

**¿Por qué debo escanear dos veces?**

Cada paso que mueve la muestra se verifica con su etiqueta. Un escaneo erróneo o ausente bloquea el paso y queda registrado.

**Última verificación:** 4c12c28 · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
