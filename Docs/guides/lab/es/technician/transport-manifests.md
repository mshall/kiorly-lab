---
guideId: lab.technician.transport-manifests
taskId: lab.manifest.manage
persona: technician
product: lab
locale: es
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /storage
deepLink: /storage
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Enviar muestras a otra sucursal o a un laboratorio de referencia

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Crear un manifiesto de transporte con las muestras almacenadas, despacharlo, seguirlo y registrar lo que llegó.

**A quién va dirigido:** Tecnólogos y supervisores que gestionan manifiestos.

**Resultado:** El manifiesto pasa de «Borrador» a «Despachado» y, en el destino, a «Recibido». Cualquier faltante se señala.

## 2. Dónde empezar

- **Ruta:** Laboratorio › Almacenamiento y transporte
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** En una pantalla estrecha, abra el botón de menú de la parte superior izquierda para ver el menú lateral.

## 3. Antes de empezar

- Las muestras están almacenadas («Almacenada»).
- Conoce al mensajero y el destino.
- Permisos necesarios: `specimens.read`, `manifests.manage`

## 4. Pasos

1. Abra «Almacenamiento y transporte» en el menú lateral.
2. Seleccione «Transporte».
3. Seleccione «Manifiesto nuevo».
4. Elija «Entre sucursales» o «Derivación a otro laboratorio» en «Tipo».
5. Escriba el nombre del mensajero en el campo «Mensajero».
6. Marque «Specimens». Marque cada muestra almacenada que se enviará. Una muestra que ya está en un manifiesto abierto no se puede añadir.
7. Seleccione «Guardar».
8. Seleccione «Despachar».

## 5. Cuando su pantalla es distinta

- **Si el tipo de manifiesto es Entre sucursales** (después del paso 4): Elija la sucursal de destino en «Sucursal de destino».
- **Si el tipo de manifiesto es Envío externo** (después del paso 4): Escriba el nombre del laboratorio de referencia en el campo «Laboratorio de referencia / destino».
- **Si el manifiesto está despachado o en tránsito** (después del paso 8): Seleccione «Evento de seguimiento». Elija «Recogido», «En tránsito», «Retrasado», «Entregado» o «Nota».
- **Si el manifiesto está despachado o en tránsito** (después del paso 8): Escanee cada código de barras que llegó, uno por línea, y luego pulse «Recibir» en el campo «Códigos de barras escaneados», o escríbalo.
- **Si el manifiesto sigue en borrador:** Un manifiesto en borrador aún se puede cancelar con «Cancelar» antes del envío.
- **Si usted no tiene el permiso manifests.manage:** Sin el permiso de manifiestos puede leer la pestaña «Transporte», pero los botones no aparecen.
- **Si sin conexión:** No hay modo sin conexión. Imprima o anote la lista de muestras antes de que salga el mensajero y registre el manifiesto al volver a estar en línea.

## 6. Cómo saber que funcionó

- El manifiesto aparece en la tabla con su número y el estado «Despachado».
- Se añade una línea de seguimiento por cada evento que registre.

## 7. Corregir, cancelar o revertir

- Solo un manifiesto «Borrador» se puede cancelar con «Cancelar». Tras el envío, registre «Retrasado» o «Nota» y avise al supervisor.

## 8. Problemas frecuentes

- **Qué ve:** «Escriba primero el mensajero»
  - **Causa probable:** El campo del mensajero está vacío.
  - **Siguiente paso seguro:** Escriba el nombre del mensajero y guarde.
- **Qué ve:** «A specimen is already on an open manifest»
  - **Causa probable:** Una muestra elegida ya está en un manifiesto abierto.
  - **Siguiente paso seguro:** Desmárquela o termine antes el otro manifiesto.
- **Qué ve:** «Un código de barras escaneado no está en este manifiesto»
  - **Causa probable:** Un código escaneado no está en este manifiesto.
  - **Siguiente paso seguro:** Quítelo de la lista y revise el tubo; no lo reciba aquí.
- **Qué ve:** «Elija otra sucursal de destino»
  - **Causa probable:** La sucursal de destino es la misma que la remitente.
  - **Siguiente paso seguro:** Elija otro destino.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Entregar una muestra recolectada para su transporte](../collector/transport.md)
- [Recibir una muestra e iniciar su procesamiento](../technician/receive-specimen.md)

### Preguntas frecuentes

**¿Necesito un manifiesto para un tubo que va a otro puesto del mismo laboratorio?**

No. Use «Iniciar el transporte» en el panel de la muestra.

**Última verificación:** 4c12c28 · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
