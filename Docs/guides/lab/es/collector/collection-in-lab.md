---
guideId: lab.collector.collection-in-lab
taskId: lab.specimen.collect
persona: collector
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

# Identificar al paciente y tomar una muestra en el laboratorio

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Hacer coincidir el tubo con el pedido mediante su etiqueta y marcar la muestra como tomada.

**A quién va dirigido:** Flebotomistas y recolectores que trabajan en el laboratorio.

**Resultado:** El estado de la muestra pasa a recolectada y se añade una línea a la cadena de custodia.

## 2. Dónde empezar

- **Ruta:** Laboratorio › Recepción de muestras
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** En una pantalla estrecha, abra el botón de menú de la parte superior izquierda para ver el menú lateral.

## 3. Antes de empezar

- El pedido existe y sus etiquetas están impresas.
- Dos identificadores del paciente están verificados en el pedido.
- Permisos necesarios: `specimens.read`, `specimens.collect`

## 4. Pasos

1. Abra «Recepción de muestras» en el menú lateral.
2. Escanee el código de barras de la etiqueta del tubo, o escriba el número de acceso en el campo «Escanee o escriba un código de barras», o escríbalo.
3. Seleccione «Abrir».
4. Escanee la etiqueta del tubo que tiene en la mano; debe coincidir con la muestra en pantalla en el campo «Escanee la etiqueta de la muestra», o escríbalo.
5. Escriba la temperatura en °C si su procedimiento lo pide en el campo «Temperatura (°C)».
6. Seleccione «Marcar como tomada».

## 5. Cuando su pantalla es distinta

- **Si el pedido indica que la identidad no está verificada y usted tiene el permiso orders.create** (después del paso 3): Seleccione «Registrar la verificación». Abra primero el pedido y marque dos identificadores que comparó con el paciente.
- **Si usted tiene el permiso specimens.label** (después del paso 6): Seleccione «Imprimir etiqueta». Solo si la etiqueta está dañada o falta.
- **Si el pedido indica que la identidad no está verificada y usted no tiene el permiso orders.create:** Si el panel muestra «Verifique dos datos de identidad del paciente en la orden antes de la toma de la muestra.» y usted no puede verificar la identidad, deténgase aquí y pase al paciente a un colega que pueda. No tome la muestra antes de verificar dos identificadores.
- **Si sin conexión:** La pantalla de acceso no tiene modo sin conexión. Si se cae la conexión, conserve el tubo con la hoja del pedido y repita desde el paso 1 al volver. No se registra nada antes de pulsar «Marcar como tomada».
- **Si usted no tiene el permiso specimens.collect:** Sin el permiso de recolección no aparece el botón «Marcar como tomada».

## 6. Cómo saber que funcionó

- El panel de la muestra muestra el estado «Tomada» o el evento «Tomada» en «Cadena de custodia».
- Los botones siguientes disponibles son «Iniciar el transporte» o «Recibir».

## 7. Corregir, cancelar o revertir

- La cadena de custodia solo admite añadidos y no se puede editar («La cadena de custodia es de solo adición y no se puede editar.»). No puede deshacer una recolección.
- Si el tubo es erróneo o inservible, avise al técnico: lo rechaza con un motivo y se solicita una nueva toma.

## 8. Problemas frecuentes

- **Qué ve:** «La etiqueta escaneada no coincide con esta muestra. El procesamiento está bloqueado.»
  - **Causa probable:** El código escaneado no pertenece a esta muestra.
  - **Siguiente paso seguro:** Deténgase. El escaneo erróneo queda registrado. Compare el tubo con el pedido y el nombre del paciente antes de escanear de nuevo.
- **Qué ve:** «Verifique primero dos datos de identidad del paciente.»
  - **Causa probable:** No se verificó la identidad en el pedido.
  - **Siguiente paso seguro:** Verifique dos identificadores con el paciente o pase el caso a quien pueda registrarlo.
- **Qué ve:** «Agregue el sexo y la fecha de nacimiento del paciente a su ficha antes de tomar la muestra.»
  - **Causa probable:** Al expediente del paciente le falta el sexo o la fecha de nacimiento.
  - **Siguiente paso seguro:** Pida a recepción que complete el expediente y continúe.
- **Qué ve:** «That step is not allowed from the current specimen state.»
  - **Causa probable:** La muestra ya pasó de este paso.
  - **Siguiente paso seguro:** Actualice el panel y lea su estado antes de hacer nada más.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Entregar una muestra recolectada para su transporte](../collector/transport.md)
- [Imprimir y reimprimir las etiquetas de las muestras](../reception/labels-reprints.md)
- [Recolectar en el domicilio del paciente con la app de recolección](../collector/home-collection-route.md)
- [Recibir una muestra e iniciar su procesamiento](../technician/receive-specimen.md)

### Preguntas frecuentes

**¿Debo escribir la temperatura cada vez?**

Solo cuando el procedimiento de su laboratorio lo exija. El campo es opcional en pantalla.

**Última verificación:** 20a0d8a · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
