---
guideId: lab.reception.order-intake
taskId: lab.order.create
persona: reception
product: lab
locale: es
dir: ltr
riskTier: standard
reviewStatus: MACHINE_DRAFT
route: /orders/new
deepLink: /orders/new
sourceVersion: 4c12c28
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Registrar un nuevo pedido de análisis

> Borrador automático: aún no revisado por un hablante nativo.

## 1. Qué va a hacer

Registrar a un paciente, confirmar su identidad, elegir las pruebas y los canales de consentimiento, y crear el pedido.

**A quién va dirigido:** El personal de recepción que puede crear pedidos.

**Resultado:** Se abre la página del pedido con el número y una barra de avance. El pedido está listo para tomar la muestra.

## 2. Dónde empezar

- **Ruta:** Recepción de pacientes › Órdenes › Orden nueva
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** En una pantalla estrecha, abra el botón de menú de la parte superior izquierda para ver el menú lateral.

## 3. Antes de empezar

- Ha iniciado sesión y ve «Órdenes» en el menú lateral.
- El paciente está presente con un documento de identidad o su teléfono.
- Permisos necesarios: `orders.create`, `patients.read`
- Interruptores que deben estar activados: `lab.module`

## 4. Pasos

1. Abra «Órdenes» en el menú lateral.
2. Seleccione «Orden nueva».
3. Escriba el nombre, el teléfono o los últimos 4 dígitos del documento del paciente en el campo «Buscar un paciente existente».
4. Marque «Datos de identidad comprobados con el paciente». Marque al menos dos casillas («Fecha de nacimiento», «Teléfono», «Documento nacional de identidad») después de comparar cada una con el paciente que tiene delante.
5. Escriba el nombre o el código de la prueba en el campo «Buscar».
6. Marque «Pruebas». Marque cada prueba que necesite el paciente. Los paquetes aparecen en «Paquetes».
7. Elija «Sin cita» o «Médico remitente» en «Origen».
8. Elija ROUTINE, URGENT o STAT (se muestran tal cual) en «Prioridad».
9. Marque «Result-sharing consent». Marque solo los canales que aceptó el paciente (por ejemplo «Informe impreso»). Los resultados solo se entregan por esos canales.
10. Seleccione «Crear orden».

## 5. Cuando su pantalla es distinta

- **Si eligió a un paciente existente** (después del paso 3): Elija la persona que coincide en la lista en «Paciente».
- **Si registra a un paciente nuevo y usted tiene el permiso patients.write** (después del paso 3): Escriba el nombre completo del paciente en el campo «Nombre completo».
- **Si registra a un paciente nuevo y usted tiene el permiso patients.write** (después del paso 3): Escriba la fecha de nacimiento en el campo «Fecha de nacimiento».
- **Si registra a un paciente nuevo y usted tiene el permiso patients.write** (después del paso 3): Elija «Femenino» o «Masculino» según el expediente del paciente en «Sexo».
- **Si registra a un paciente nuevo y usted tiene el permiso patients.write** (después del paso 3): Escriba el número de teléfono del paciente en el campo «Teléfono».
- **Si registra a un paciente nuevo y usted tiene el permiso patients.write** (después del paso 3): Escriba el documento nacional si el paciente lo tiene en el campo «Documento nacional de identidad».
- **Si una prueba elegida requiere ayuno** (después del paso 6): Marque «Ayuno confirmado por el paciente».
- **Si usted tiene el permiso referrers.read** (después del paso 7): Elija el médico remitente del directorio en «Remitente».
- **Si el interruptor está activado: lab.home_collection y su plan incluye home_collection** (después del paso 9): Marque «Toma de muestras a domicilio». Luego elija la fecha en «Fecha de toma de muestras», un horario y escriba la dirección de la visita en «Dirección».
- **Si usted no tiene el permiso orders.create:** Sin este permiso la lista «Órdenes» se abre solo para consulta y no aparece el botón «Orden nueva». Consulte al propietario del laboratorio; no use la cuenta de otra persona.
- **Si el interruptor está desactivado: lab.module:** Cuando el módulo del laboratorio está desactivado, aparece una insignia de aviso («El módulo de laboratorio está DESACTIVADO: no se admiten órdenes nuevas») en la barra superior y se rechazan los pedidos nuevos.
- **Si sin conexión:** La captura de pedidos no tiene modo sin conexión. Espere a recuperar la conexión y pulse «Crear orden». No se guarda nada antes.

## 6. Cómo saber que funcionó

- Se abre la página del pedido con el número y el nombre del paciente.
- La barra de avance muestra «Solicitada» como completado.

## 7. Corregir, cancelar o revertir

- Antes de pulsar «Crear orden», cambie cualquier campo o use «Cambiar» para elegir a otro paciente.
- Después de crear el pedido, ábralo y use «Cancelar la orden» (requiere el permiso de cancelar). Se registra un motivo. Un pedido con trabajo en curso no se puede cancelar.

## 8. Problemas frecuentes

- **Qué ve:** «Verifique primero dos datos de identidad del paciente.»
  - **Causa probable:** Hay menos de dos identificadores marcados, o el expediente no tiene un segundo identificador.
  - **Siguiente paso seguro:** Añada el dato que falta al expediente, compárelo con el paciente y marque dos casillas.
- **Qué ve:** «Algunos códigos de prueba no están en su catálogo.»
  - **Causa probable:** Un código de prueba no está en el catálogo del laboratorio.
  - **Siguiente paso seguro:** Quítelo y elija la prueba de la lista. No vuelva a escribir códigos.
- **Qué ve:** «Esto puede duplicar otra orden del mismo paciente. Confirme que no es un duplicado.»
  - **Causa probable:** El mismo paciente ya tiene un pedido muy parecido.
  - **Siguiente paso seguro:** Abra el pedido existente desde «Órdenes» y revíselo primero. Cree uno nuevo solo si de verdad es una solicitud nueva.
- **Qué ve:** «Esta función está desactivada para su laboratorio.»
  - **Causa probable:** El laboratorio desactivó esta capacidad.
  - **Siguiente paso seguro:** Pregunte al propietario del laboratorio si debe activarse. Mientras tanto use el circuito habitual dentro del laboratorio.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.
- **Qué ve:** «Su sesión finalizó tras un periodo de inactividad. Inicie sesión de nuevo.»
  - **Causa probable:** La sesión terminó tras un periodo sin actividad.
  - **Siguiente paso seguro:** Vuelva a iniciar sesión y compruebe si se guardó su última acción antes de repetirla.

## 9. Guías relacionadas

- [Imprimir y reimprimir las etiquetas de las muestras](../reception/labels-reprints.md)
- [Identificar al paciente y tomar una muestra en el laboratorio](../collector/collection-in-lab.md)
- [Entregar un informe firmado y revisar su estado de entrega](../reception/delivery-status.md)

### Preguntas frecuentes

**El paciente no tiene documento nacional. ¿Puedo crear el pedido igualmente?**

Sí, si dos identificadores más (por ejemplo fecha de nacimiento y teléfono) constan en el expediente y usted los verificó.

**Última verificación:** 4c12c28 · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
