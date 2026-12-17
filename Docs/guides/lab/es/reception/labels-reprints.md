---
guideId: lab.reception.labels-reprints
taskId: lab.specimen.label
persona: reception
product: lab
locale: es
dir: ltr
riskTier: standard
reviewStatus: MACHINE_DRAFT
route: /orders
deepLink: /orders
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Imprimir y reimprimir las etiquetas de las muestras

> Borrador automático: aún no revisado por un hablante nativo.

## 1. Qué va a hacer

Imprimir las etiquetas con código de barras de un pedido, o reimprimir la de una sola muestra.

**A quién va dirigido:** Recepción y cualquier persona que pueda imprimir etiquetas.

**Resultado:** Las etiquetas se imprimen y cada reimpresión queda anotada en la cadena de custodia de la muestra.

## 2. Dónde empezar

- **Ruta:** Recepción de pacientes › Órdenes
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** En una pantalla estrecha, abra el botón de menú de la parte superior izquierda para ver el menú lateral.

## 3. Antes de empezar

- El pedido existe y sus muestras ya fueron creadas.
- Hay una impresora de etiquetas configurada en el diálogo de impresión del navegador. La etiqueta en pantalla es solo una vista previa.
- Permisos necesarios: `orders.read`, `specimens.read`, `specimens.label`

## 4. Pasos

1. Abra «Órdenes» en el menú lateral.
2. Escriba el número de pedido o el nombre del paciente en el campo «Buscar órdenes».
3. Elija el pedido de la lista para abrirlo en «Orden».
4. Seleccione «Etiquetas de muestras (código de barras + QR)».
5. Revise «Etiquetas de muestras (código de barras + QR)»: cada etiqueta muestra el nombre del paciente, el código de barras, un código QR y el número de acceso.
6. Seleccione «Imprimir».

## 5. Cuando su pantalla es distinta

- **Si usted tiene el permiso specimens.read** (después del paso 6): Abra «Recepción de muestras» en el menú lateral. Para reimprimir una sola etiqueta más tarde (por ejemplo si se manchó), abra la muestra desde ahí.
- **Si usted tiene el permiso specimens.read** (después del paso 6): Escanee el número de acceso del tubo en el campo «Escanee o escriba un código de barras», o escríbalo.
- **Si usted tiene el permiso specimens.read** (después del paso 6): Seleccione «Abrir».
- **Si usted tiene el permiso specimens.label** (después del paso 6): Seleccione «Imprimir etiqueta».
- **Si usted no tiene el permiso specimens.label:** Sin el permiso de etiquetas puede ver la vista previa, pero el botón «Imprimir etiqueta» está oculto. Pida ayuda a un colega que pueda imprimir.
- **Si vista de solo lectura:** Un pedido cancelado o entregado sigue mostrando sus etiquetas solo para consulta; no reimprima etiquetas de un trabajo terminado.
- **Si sin conexión:** Imprimir requiere conexión porque cada reimpresión queda registrada en el historial de la muestra. Reconéctese primero.

## 6. Cómo saber que funcionó

- Se abre el diálogo de impresión del navegador con las etiquetas.
- En una reimpresión individual sube el contador junto a «Etiqueta de la muestra» y aparece una línea nueva en «Cadena de custodia».

## 7. Corregir, cancelar o revertir

- Una etiqueta impresa no se puede deshacer. Quite la etiqueta equivocada del tubo e imprima otra del mismo modo.
- Si una etiqueta tiene un código equivocado o es de otro pedido, no escriba sobre ella: un supervisor la corrige desde «Specimen exceptions».

## 8. Problemas frecuentes

- **Qué ve:** «Vista previa de la etiqueta no disponible.»
  - **Causa probable:** La muestra aún no tiene una etiqueta imprimible.
  - **Siguiente paso seguro:** Actualice la página. Si sigue igual, avise al supervisor del laboratorio; no escriba las etiquetas a mano.
- **Qué ve:** «La etiqueta escaneada no coincide con esta muestra. El procesamiento está bloqueado.»
  - **Causa probable:** El código escaneado no es el que se imprimió para esta muestra.
  - **Siguiente paso seguro:** Deténgase. Compare el tubo con el pedido en pantalla y llame al supervisor si no coinciden.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Registrar un nuevo pedido de análisis](../reception/order-intake.md)
- [Identificar al paciente y tomar una muestra en el laboratorio](../collector/collection-in-lab.md)
- [Recibir una muestra e iniciar su procesamiento](../technician/receive-specimen.md)

### Preguntas frecuentes

**¿Por qué hay un contador junto al botón de imprimir?**

Cuenta cuántas veces se imprimió esta etiqueta. El supervisor puede ver las reimpresiones.

**Última verificación:** 20a0d8a · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
