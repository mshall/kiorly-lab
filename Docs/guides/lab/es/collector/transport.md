---
guideId: lab.collector.transport
taskId: lab.specimen.transport
persona: collector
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

# Entregar una muestra recolectada para su transporte

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Registrar que un tubo recolectado salió de sus manos y va hacia el banco u otro lugar.

**A quién va dirigido:** Flebotomistas y recolectores.

**Resultado:** La muestra muestra «Transporte iniciado» en su cadena de custodia.

## 2. Dónde empezar

- **Ruta:** Laboratorio › Recepción de muestras
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** En una pantalla estrecha, abra el botón de menú de la parte superior izquierda para ver el menú lateral.

## 3. Antes de empezar

- El estado de la muestra es «Tomada».
- Permisos necesarios: `specimens.read`, `specimens.collect`

## 4. Pasos

1. Abra «Recepción de muestras» en el menú lateral.
2. Escanee el código de barras del tubo recolectado en el campo «Escanee o escriba un código de barras», o escríbalo.
3. Seleccione «Abrir».
4. Escanee la misma etiqueta del tubo otra vez en el campo «Escanee la etiqueta de la muestra», o escríbalo.
5. Escriba la temperatura de transporte en °C si su procedimiento lo pide en el campo «Temperatura (°C)».
6. Seleccione «Iniciar el transporte».

## 5. Cuando su pantalla es distinta

- **Si usted no tiene el permiso specimens.collect:** Sin el permiso de recolección no aparece el botón «Iniciar el transporte».
- **Si usted tiene el permiso manifests.manage:** El envío de varias muestras a otra sucursal o a un laboratorio de referencia se hace con un manifiesto, no con este botón. Vea la guía de técnico relacionada.
- **Si sin conexión:** Aquí no hay modo sin conexión. Conserve el tubo como indica su procedimiento y registre el transporte al volver la conexión.

## 6. Cómo saber que funcionó

- El estado pasa a «En tránsito».
- La persona que recibe ve ahora «Recibir».

## 7. Corregir, cancelar o revertir

- Un registro de transporte no se puede quitar. Si el tubo en realidad no se entregó, avise al supervisor para explicar el historial con una nota.

## 8. Problemas frecuentes

- **Qué ve:** «La etiqueta escaneada no coincide con esta muestra. El procesamiento está bloqueado.»
  - **Causa probable:** La etiqueta escaneada no es de esta muestra.
  - **Siguiente paso seguro:** Deténgase y compare el tubo con la muestra en pantalla.
- **Qué ve:** «That step is not allowed from the current specimen state.»
  - **Causa probable:** La muestra no está en estado recolectada.
  - **Siguiente paso seguro:** Actualice y lea primero el estado.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Identificar al paciente y tomar una muestra en el laboratorio](../collector/collection-in-lab.md)
- [Recibir una muestra e iniciar su procesamiento](../technician/receive-specimen.md)
- [Enviar muestras a otra sucursal o a un laboratorio de referencia](../technician/transport-manifests.md)

### Preguntas frecuentes

**¿Quién registra que el tubo llegó?**

El técnico, con «Recibir». Vea la guía relacionada.

**Última verificación:** 4c12c28 · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
