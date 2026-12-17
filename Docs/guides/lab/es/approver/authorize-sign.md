---
guideId: lab.approver.authorize-sign
taskId: lab.report.sign
persona: approver
product: lab
locale: es
dir: ltr
riskTier: clinical
reviewStatus: MACHINE_DRAFT
nativeReview: NEEDS_NATIVE_REVIEW
route: /release
deepLink: /release
sourceVersion: 20a0d8a
lastVerified: 2026-12-17
lastVerifiedResult: SOURCE_CHECKED_NOT_RUN_LIVE
---

# Revisar un informe y firmarlo

> Debe revisarlo un hablante nativo antes de publicarse (pasos de resultados, entrega o financieros).

## 1. Qué va a hacer

Revisar el resumen de un pedido totalmente validado y firmar el informe del laboratorio.

**A quién va dirigido:** Firmantes autorizados con licencia vigente.

**Resultado:** El informe existe como versión firmada y pasa a «Firmado, pendiente de liberación».

## 2. Dónde empezar

- **Ruta:** Laboratorio › Liberación de resultados
- **Apertura rápida:** Pulse Ctrl+Mayús+K (Cmd+Mayús+K en Mac) para abrir el buscador de pantallas y escriba el nombre de la pantalla.
- **En teléfono o tableta:** Esta tarea está pensada para una pantalla de computadora. En el teléfono, pida a un colega en un puesto que la termine, o abra la misma dirección en una pantalla mayor.

## 3. Antes de empezar

- Todos los resultados del pedido están validados médicamente y el control de calidad los cubre. «Un informe solo se puede firmar cuando todos los resultados están validados, cubiertos por un control de calidad aprobado y firmados por un firmante autorizado. Cada canal requiere el consentimiento del paciente.»
- Permisos necesarios: `reports.read`, `reports.sign`

## 4. Pasos

1. Abra «Liberación de resultados» en el menú lateral.
2. Revise «Listo para firmar»: busque el pedido; solo se listan los pedidos con todos los resultados validados y cubiertos por un control de calidad aprobado.
3. Seleccione «Firmar el informe».
4. En «Firmar el informe»: lea el resumen: número de resultados, valores anormales y críticos, y luego cada analito con su valor.
5. Seleccione «Firmar el informe». Esto firma con su nombre y su licencia («Firmando como …»).

## 5. Cuando su pantalla es distinta

- **Si usted no tiene el permiso reports.sign:** Sin el permiso de firma la fila muestra la insignia «Solo firmantes» en lugar del botón.
- **Si el pedido muestra elementos que deben completarse antes de firmar:** Un aviso indica cuántos elementos deben completarse antes de firmar («Deben completarse … elemento(s) antes de firmar.»). Abra el pedido, complételos y firme.
- **Si un resultado es crítico:** Si un resultado es crítico, el resumen lo cuenta. El reconocimiento del valor crítico se hace en «Critical values»; firmar no lo sustituye.
- **Si sin conexión:** No hay modo sin conexión: una firma necesita que el servidor verifique la licencia y el control de calidad. Reintente cuando haya conexión.

## 6. Cómo saber que funcionó

- Aparece el mensaje «Informe firmado».
- La página del pedido lista la versión con la hora de firma en «Informes».

## 7. Corregir, cancelar o revertir

- Un informe firmado nunca se borra. Si debe retirarse, use la guía de revocación; después se puede firmar un informe corregido como nueva versión.

## 8. Problemas frecuentes

- **Qué ve:** «Aún no todos los resultados están validados.»
  - **Causa probable:** Aún no todos los resultados están validados.
  - **Siguiente paso seguro:** Abra el pedido y vea qué elementos faltan.
- **Qué ve:** «La cobertura del control de calidad falta, no es aprobada o es demasiado antigua.»
  - **Causa probable:** La cobertura de control de calidad falta, falló o es demasiado antigua.
  - **Siguiente paso seguro:** Pida al tecnólogo que registre una corrida de control aprobada.
- **Qué ve:** «Solo un firmante con una licencia vigente puede hacerlo.»
  - **Causa probable:** Su licencia de firmante falta o venció.
  - **Siguiente paso seguro:** Pida al propietario del laboratorio que la actualice en la configuración del personal.
- **Qué ve:** «Su rol requiere autenticación de varios factores.»
  - **Causa probable:** Su rol necesita un segundo factor de inicio de sesión.
  - **Siguiente paso seguro:** Complete la verificación adicional y firme de nuevo.
- **Qué ve:** «No tiene acceso a esta página»
  - **Causa probable:** Su rol no incluye esta pantalla.
  - **Siguiente paso seguro:** No use otra cuenta. Pida al propietario del laboratorio que revise su rol.

## 9. Guías relacionadas

- [Revisar los resultados y validarlos médicamente](../approver/review-validation.md)
- [Entregar al paciente un informe firmado](../approver/release-report.md)
- [Retirar un informe erróneo y firmar uno corregido](../approver/corrections-revocation.md)

### Preguntas frecuentes

**¿Puedo firmar en nombre de otro firmante?**

No. La firma se registra con el nombre y la licencia de la persona que inició sesión.

**Última verificación:** 20a0d8a · 2026-12-17

**Comentarios:** ¿Algo de esta guía no coincide con su pantalla? Avise al propietario del laboratorio o al equipo de soporte de Kiorly e indique el nombre de la guía y la versión que figura arriba.
