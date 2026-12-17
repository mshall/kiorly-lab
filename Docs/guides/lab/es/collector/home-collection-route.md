---
guideId: lab.collector.home-collection-route
taskId: lab.homecollection.perform
persona: collector
product: lab
locale: es
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /phleb
deepLink: /phleb
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Recolectar en el domicilio del paciente con la app de recolección

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Seguir la ruta de hoy, registrar su llegada a la visita, verificar al paciente, escanear cada tubo y confirmar la recolección.

**A quién va dirigido:** Los recolectores que hacen visitas a domicilio.

**Resultado:** La visita queda marcada como recolectada y sus tubos siguen al laboratorio con sus etiquetas verificadas.

## 2. Dónde empezar

- **Ruta:** Aplicación de toma de muestras
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** Esta es la pantalla del teléfono: abra la misma dirección en el navegador del teléfono e inicie sesión. Los botones son grandes para usarlos con una mano.

## 3. Antes de empezar

- La recolección a domicilio está activada en el laboratorio y su plan la incluye.
- Tiene una visita asignada hoy y lleva las etiquetas de los tubos impresas.
- Permisos necesarios: `collection.perform`, `orders.read`
- Interruptores que deben estar activados: `lab.home_collection`
- Capacidad del plan necesaria: `home_collection`

## 4. Pasos

1. Abra «Aplicación de toma de muestras» en el menú lateral.
2. Revise «Ruta del recolector»: las visitas de hoy en orden; cada una muestra su horario, la zona y las pruebas.
3. Seleccione «Iniciar». Permita la ubicación cuando el teléfono lo pida.
4. Seleccione «He llegado».
5. Seleccione «Tomar la muestra».
6. Escanee la etiqueta de cada tubo y luego pulse «Agregar» en el campo «Escanee la etiqueta de cada tubo», o escríbalo.
7. Seleccione «Tomar foto». Tome una foto de las etiquetas llenadas. Se guarda en privado y solo se vincula a esta recolección.
8. Seleccione «Confirmar la toma de la muestra».

## 5. Cuando su pantalla es distinta

- **Si el pedido indica que la identidad no está verificada** (después del paso 5): Marque «Verifique dos datos de identidad con el paciente». Marque dos identificadores solo después de comparar cada uno con el paciente.
- **Si no se pudo completar la visita** (después del paso 5): Escriba qué ocurrió (al menos 2 caracteres) en el campo «Motivo si la visita falló». Luego pulse «Marcar la visita como fallida» en lugar del botón de confirmar.
- **Si sin conexión:** La pantalla sigue funcionando sin conexión: la insignia muestra «Sin conexión» y sus acciones esperan en una cola («… acción(es) pendiente(s) de sincronizar»). Al volver la conexión pulse «Sincronizar ahora». Borre las acciones fallidas con «Descartar el fallo» solo después de avisar al supervisor.
- **Si el interruptor está activado: lab.home_collection y su plan incluye home_collection:** Durante una visita aparece un panel de seguridad con «Estoy bien», «SOS» y «Abandonar la visita: peligro». Si no se siente seguro pulse «Abandonar la visita: peligro»: nunca se cuenta en su contra.
- **Si el interruptor está desactivado: lab.home_collection:** Cuando la recolección a domicilio está desactivada en el laboratorio, la ruta no carga y aparece un error. Use la guía de recolección en el laboratorio.

## 6. Cómo saber que funcionó

- La tarjeta de la visita se pone gris y ya no ofrece botones de acción.
- La página del pedido muestra «Foto de la etiqueta archivada» cuando se tomó una foto.

## 7. Corregir, cancelar o revertir

- Antes de pulsar «Confirmar la toma de la muestra», cierre la ventana y reabra la visita con «Tomar la muestra». Tras confirmar, una recolección no se puede revertir: avise al supervisor.

## 8. Problemas frecuentes

- **Qué ve:** «Un código escaneado no coincide con estos tubos.»
  - **Causa probable:** Un código escaneado no pertenece a los tubos de esta visita.
  - **Siguiente paso seguro:** No confirme. Compare cada tubo con la lista y escanee de nuevo.
- **Qué ve:** «El registro de llegada necesita su ubicación.»
  - **Causa probable:** El teléfono no compartió su ubicación.
  - **Siguiente paso seguro:** Permita la ubicación en el navegador y pulse el botón otra vez.
- **Qué ve:** «Esta toma de muestras está asignada a otra persona.»
  - **Causa probable:** Esta visita está asignada a otro recolector.
  - **Siguiente paso seguro:** No la tome. Pida al supervisor que la reasigne.
- **Qué ve:** «Esta ruta es para flebotomistas y recolectores. Su rol no puede abrirla.»
  - **Causa probable:** Su rol no incluye rutas de recolección.
  - **Siguiente paso seguro:** Consulte al propietario del laboratorio. No use la cuenta de otra persona.
- **Qué ve:** «Su plan no incluye esta función.»
  - **Causa probable:** La suscripción del laboratorio no incluye esta capacidad.
  - **Siguiente paso seguro:** Pida al propietario del laboratorio que revise el plan. No se guardó nada.

## 9. Guías relacionadas

- [Identificar al paciente y tomar una muestra en el laboratorio](../collector/collection-in-lab.md)
- [Entregar una muestra recolectada para su transporte](../collector/transport.md)
- [Registrar un nuevo pedido de análisis](../reception/order-intake.md)

### Preguntas frecuentes

**¿Se muestra la dirección completa del paciente?**

A veces solo se muestra el distrito («Dirección oculta (solo el distrito)»). Es intencional.

**Última verificación:** 4c12c28 · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
