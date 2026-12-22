# Presupuesto consolidado en Google Sheets

Cada proyecto tiene un solo archivo de Google Sheets dentro de una carpeta `House Planner · <proyecto>` en el Drive del propietario. Todas las categorías se consultan como vistas del mismo presupuesto en la aplicación. No se crean archivos por categoría o borrador.

## Registrar una factura desde el asistente

Un administrador con una hoja vinculada y un análisis ya aplicado puede adjuntar una factura en PDF, JPEG, PNG o WebP de hasta 8 MB. Al elegir el archivo, el asistente pregunta qué querés hacer. Podés escribir o tocar **Guardala**. Te preguntará si querés actualizar el Excel de Drive, registrar el pago y vincular el comprobante. Hasta ese momento el archivo se queda en tu dispositivo.

Respondé **Sí** o tocá **Sí, ver cambios** para enviar la factura y pedir una propuesta de reparto entre partidas existentes. **No, volver** conserva el adjunto para otra consulta. **Quitar** lo descarta. También podés pedir un resumen o escribir una instrucción específica. Ningún mensaje del chat aprueba el gasto.

Podés pedir «Registrá esta factura» o «Agregá una línea de materiales varios para los clavos» sin nombrar Drive. El asistente busca partidas por el producto y su uso. Que el proveedor coincida con el de otra compra no basta para elegirla. Un producto nuevo puede ir bajo una partida general adecuada, como consumibles. Si falta un dato o hay varias partidas igualmente válidas, el asistente puede pedir una aclaración.

1. Revisá el número de factura, la fecha, el proveedor, el total, la partida, las líneas nuevas y el cambio en Gasto. Si la partida está clara y el detalle es incierto, la línea se llama **Varios** y conserva los datos legibles del producto. Si hay varias partidas posibles, el asistente puede pedir una aclaración. En **Ver detalles** encontrás el archivo y las celdas. Las partidas descartadas durante la búsqueda quedan fuera de la tarjeta. Responder en el chat no autoriza la escritura.
2. Si el producto o la propuesta son incorrectos, escribí la corrección en el chat mientras esté pendiente la revisión. Por ejemplo, «Son clavos. Creá una línea de materiales varios». El asistente vuelve a preparar la vista previa con el mismo adjunto e invalida la aprobación anterior.
3. Si la factura está pagada por completo y el gasto todavía no figura en Pagos ni en Drive, revisá **Fecha de pago**. Se propone la fecha de factura y podés cambiarla. Marcá la casilla y pulsá **Confirmar pago**. La aprobación del administrador autoriza guardar el comprobante, verificar el gasto en Drive y registrar el pago vinculado en House Planner. La tarjeta final identifica el monto y la partida y permite abrir el comprobante.

El chat conserva el nombre del adjunto. Cuando encuentra un comprobante anterior, distingue si coincide el archivo o el proveedor y el número. **Ver comprobante existente** abre el registro para consultarlo. Una coincidencia por sí sola no demuestra que Drive se haya actualizado. Las conversaciones anteriores a este registro de aprobaciones conservan sus mensajes originales sin atribuirles aprobaciones retroactivas.

En proyectos con el registro unificado de pagos, cada partida recibe un pago por su importe y todos se vinculan al mismo comprobante. El total de **Pagado** y el historial de pagos se actualizan al guardar. No se publica el plan ni se requiere importar el gasto otra vez. Las propuestas antiguas, los proyectos con registro anterior y las solicitudes expresas sin pago conservan el botón **Crear comprobante y actualizar Drive**, que no registra un pago.

Si Drive ya está actualizado y falta confirmar el pago, revisá Pagos y usá **Verificar y completar** en la misma conversación. La app vuelve a comprobar el comprobante y la marca de la operación en Sheets antes de completar el pago. No vuelvas a adjuntar la factura.

Las líneas de detalle se insertan como texto bajo su partida con el prefijo «↳ Factura ·», la referencia, la descripción y el importe. El importe numérico se suma una sola vez en la partida. El análisis posterior omite estas filas de texto. No se crean partidas nuevas. Si el nombre, el capítulo y la clasificación no identifican una única partida publicada en esa pestaña, se bloquea la operación.

La operación admite hasta 100 líneas de factura repartidas entre 25 partidas de la misma moneda. Requiere los encabezados **Partida**, **Fuera de objetivo** y **Gasto (CRC)** o **Gasto (USD)** entre las columnas A y AZ. Solo admite celdas de gasto vacías o numéricas sin fórmula. Si se cambió la estructura, volvé a analizar y revisar el presupuesto antes de reintentar.

El proyecto de Google debe tener habilitadas las API de Drive y Google Sheets y permiso de edición del archivo. El servidor verifica la revisión de Drive antes de escribir. Evitá editar esas celdas a la vez desde otra sesión. El lote de Sheets actualiza los valores de gasto, inserta el detalle de abajo hacia arriba y añade un identificador técnico de la operación. Se vuelven a leer los importes, el detalle y el identificador para comprobar el resultado.

Si la vista previa se detiene porque la API de Google Sheets está desactivada, el administrador de la aplicación debe comprobar `sheets.googleapis.com` en el proyecto de Google Cloud que usa la cuenta de Sheets de ese entorno. La lectura del archivo con `drive.googleapis.com` por sí sola no comprueba el acceso a las celdas. No hace falta volver a importar el presupuesto por ese aviso.

Una vez restablecido el acceso, tocá **Retomar acciones** en la conversación pendiente. Se vuelve a preparar la vista previa con el mismo adjunto mientras siga disponible. La escritura sigue requiriendo la aprobación del administrador del proyecto.

Si la IA falla, omite la lectura del archivo o propone una partida que no encontró, el chat no puede confirmar la operación. **Retomar acciones** conserva el adjunto. La confirmación de pago exige verificar Drive y completar el registro vinculado al comprobante.

La aplicación comprueba el permiso de edición de la hoja al preparar la propuesta y antes de crear el comprobante. Si falta, retomá la revisión cuando la cuenta de la aplicación tenga acceso de edición.

Si el comprobante se guardó y Drive quedó sin confirmar, revisá el estado y marcá la casilla para autorizar un nuevo intento. **Verificar y completar en Drive** reutiliza el comprobante y comprueba la operación. Puede escribir el gasto cuando la versión de la hoja sigue siendo la aprobada. Cada autorización corresponde a una sola versión de la propuesta. Si la hoja cambió, cotejá el comprobante y las celdas antes de corregir la hoja. Cancelar los pasos pendientes conserva los cambios ya guardados. Si eliminaste el comprobante, se bloquea el reintento y se conserva la protección contra duplicados.

### Agrupar líneas sin cambiar la partida

Con la propuesta abierta, podés elegir **Agrupar en una línea**, editar el nombre y pulsar **Actualizar propuesta**. También podés escribir «Consolidá todas las líneas en una sola llamada Gastos Varios». Si hay una sola partida, el asistente conserva la factura, la partida y el importe final con impuestos y descuentos incluidos. Sustituye el desglose por una sola línea en la propuesta, sin volver a leer la factura con IA. Si hay varias partidas, indicá cuál usar. La nueva propuesta requiere una nueva confirmación del administrador.

Si una corrección tarda, podés seguir escribiendo o elegir **Dejar de esperar**. El chat consulta el estado de la propuesta sin reenviar la solicitud. Esta opción no cancela una solicitud que ya llegó al servidor. Si el asistente repite acciones o agota los límites de la revisión, se detiene hasta que decidas cómo seguir.

### Volver a presentar una factura eliminada

Si eliminaste el comprobante después de un intento fallido, adjuntá el mismo archivo en una conversación nueva. El asistente compara la factura con el registro eliminado y verifica la hoja original, el gasto anterior de las partidas, las líneas de detalle y la marca de la operación en Drive. Si los importes siguen iguales y no encuentra el gasto, muestra **Nueva revisión**. Solo la aprobación del administrador en esa tarjeta permite crear otro comprobante y actualizar Drive. La aprobación anterior no se reutiliza.

Si la operación ya se aplicó o faltan datos para descartarla, revisá el gasto en la hoja. El asistente mantiene el bloqueo. Para facturas antiguas puede necesitar la conversación original del administrador con la operación pendiente.

## Edición en Drive y análisis manual

En un proyecto con una hoja vinculada, un administrador puede activar este modo con **Analizar con IA**. A partir de ese momento, el plan se edita en Google Sheets. House Planner muestra el último presupuesto aplicado con los pagos vigentes. El botón **Analizar con IA** lee la hoja y genera una propuesta. **Confirmar y aplicar presupuesto** es el paso que publica los cambios.

- Cada partida necesita un nombre y un **Sí** o **No** explícito en **Fuera de objetivo**. El nombre de la pestaña, la posición de las columnas, la categoría y las filas de apoyo pueden variar. Objetivo y cotización son opcionales, y deben corresponder a celdas numéricas en la moneda del proyecto. El panel muestra **Sin dato** en los indicadores que dependen de importes ausentes.
- El análisis identifica las partidas y cita sus celdas. Los pagos y los subtotales de la hoja quedan fuera de los importes del plan. La revisión compara el hash de los campos del plan por partida y muestra el antes y el después de las partidas modificadas, nuevas o retiradas. El administrador revisa las coincidencias y confirma el resultado. Antes de aplicar, la app verifica la revisión de Drive y el hash de la hoja. Si alguno cambió, se conserva el presupuesto aplicado y se solicita un nuevo análisis.
- **Pagos**, **Productos** y **Líneas de la hoja** se despliegan por partida. Los dos primeros siguen los permisos de Gastos e Inventario. Las filas de la hoja muestran pestaña y rango del último análisis aplicado.
- Conciliar una partida conserva su identidad y sus vínculos. Retirar una partida conserva los registros en Gastos e Inventario. Los importes históricos que todavía existen únicamente en el libro requieren conservar el vínculo en la propuesta.
- Se admiten hasta 250 partidas, 3500 filas con datos y un archivo de 5 MB. El sistema conserva el presupuesto aplicado si una hoja excede estos límites o el análisis queda incompleto.

## Sincronización anterior

Los proyectos que siguen con el flujo anterior conservan los siguientes comportamientos hasta que su administrador active el análisis manual.

- Los proyectos con acceso administrado usan una cuenta de servicio: sus usuarios no necesitan conectar Google para guardar. El archivo permanece privado y su propietario es una cuenta personal. El enlace se conserva al guardar, cargar XLSX o restaurar versiones. La conexión OAuth original sigue disponible para proyectos aún no migrados y para crear archivos en el Drive de un propietario.
- **Guardar** en la edición básica aplica los cambios y sincroniza la hoja. El guardado automático mantiene un borrador recuperable hasta pulsar Guardar. Los colaboradores conservan el flujo de aprobación por el propietario.
- Para incorporar cambios de la hoja, pulsá **Actualizar desde Google**. El botón también refresca los importes de **Pagado** y el historial dentro del editor, incluidos los importes eliminados que pasan a cero. Conserva los cambios del borrador abierto, sin reemplazarlo ni cambiar su versión base. Si falla la lectura posterior, **Actualizar presupuesto** reintenta solo esa consulta, sin repetir la sincronización. Si Google cambió la base, se debe reabrir el presupuesto actual desde el panel antes de publicar; el borrador anterior sigue guardado.
- **XLSX** descarga el presupuesto para trabajar sin conexión. **Subir XLSX trabajado sin conexión** actualiza el mismo archivo en Drive. La descarga incluye una marca oculta de versión; una carga desactualizada se rechaza para conciliarla con la versión actual.
- Al abrir Presupuesto se lee la copia guardada con los pagos actuales. Volver a la pestaña no sincroniza Google. Los pagos que se guardan en la app actualizan el gasto real.
- Mantener `Presupuesto`, los encabezados de la fila 3 y la columna oculta Z. Las filas pueden moverse, agregarse o quitarse; también pueden renombrarse categorías, crearse otras y trasladar partidas entre ellas. Las partidas existentes conservan sus identificadores y vínculos. Al copiar una fila y cambiar el nombre de la copia, se identifica la original comparándola con la última versión sincronizada y se asigna un identificador nuevo a la copia, sin editar Z. Si las copias son indistinguibles, se pide diferenciarlas antes de sincronizar para no trasladar vínculos a la partida equivocada. Las pestañas originales de apoyo se conservan.
- Las partidas agregadas debajo de TOTAL se incluyen en el presupuesto: la fila TOTAL se coloca después de las partidas y se actualizan sus referencias y cálculos.
- Si Google y el proyecto cambiaron a la vez, la sincronización se detiene sin sobrescribir ninguna versión. El panel permite descargar la versión local; la otra sigue en el enlace de Google.
- Si falla un intento manual de sincronización, el panel muestra la última versión guardada del plan en modo de solo lectura, junto con los pagos actuales del registro y el motivo del fallo. Los cambios de Google quedan pendientes; el aviso no confirma que se hayan importado. Si tampoco puede leerse la versión guardada, se informa que el presupuesto no está disponible. Esta recuperación no publica cambios ni omite las validaciones al guardar.
- La sincronización usa un bloqueo por proyecto y actualizaciones condicionales con ETag mediante Drive v2 (Drive v3 no proporciona ese campo para Sheets). Se conserva el historial local XLSX y el historial de Google. Si falla Google después de guardar, se informa que la sincronización está pendiente.
- Los errores temporales de escritura (429/5xx) admiten dos reintentos con el mismo ETag. Un recálculo o cambio de formato conserva el archivo actualizado de Google sin aumentar la versión lógica del plan; los cambios de valores, fórmulas o resultados del presupuesto sí invalidan borradores antiguos.
- Después de publicar, se descarga y verifica la representación convertida por Google para usarla como siguiente base de sincronización. Si un reintento recibe 412 después de una conversión, solo se considera aplicado cuando el contenido completo leído coincide con el enviado; se conserva el formato observado en Google. Los cambios locales de estructura también pueden continuar cuando la nueva revisión remota conserva exactamente el contenido y diseño de la base.
- Al importar, `syncedBaselineObjectKey` conserva la representación de Google con sus hojas de consulta, separada de `syncedObjectKey`, que identifica la copia aplicada al proyecto. Si una importación anterior perdió esas hojas en la base, solo se recupera un resumen v2 que coincida íntegramente con los importes guardados y la última revisión de pagos proyectada; los pagos actuales se aplican después desde sus registros. Los cambios reales en esas hojas siguen requiriendo conciliación.
- Si solo cambió la revisión o el formato en Google y hay ediciones locales de valores, se comparan el archivo base, el local y el remoto. Los valores locales se aplican sobre el archivo remoto conservando su formato. Los cambios divergentes de contenido o estructura requieren conciliación explícita. La escritura final sigue condicionada al ETag leído.

## Servidor

El modo `authMode: service_account` en `housePlannerGoogleBudgets/<projectId>` usa `HOUSE_PLANNER_GOOGLE_SERVICE_ACCOUNT`. Cloud Run obtiene credenciales temporales mediante IAM Credentials; su identidad tiene `roles/iam.serviceAccountTokenCreator` solamente sobre esa cuenta. No se utilizan claves JSON. La cuenta de servicio necesita permiso de edición en la carpeta y la hoja concretas, que deben existir y pertenecer a una persona. No tiene capacidad de almacenamiento propia para crear archivos en Mi unidad. El alcance Drive permite acceder exclusivamente a los archivos compartidos con ella.

Producción usa `sheets@example-house-planner.iam.gserviceaccount.com`. La transferencia a `owner@example.com` requiere aceptación de esa cuenta para cada archivo y carpeta; compartir una carpeta no transfiere la propiedad de su contenido. Cambiar el modo del vínculo solo después de verificar permisos y desplegar código compatible. Mantener la versión sincronizada existente para detectar cambios reales durante la migración.

QA tiene una hoja independiente asociada al proyecto permitido `qa-primary`. La limpieza conserva el vínculo y reemplaza también el presupuesto sintético de Google mediante una escritura condicional. Esta excepción solo admite los proyectos de QA configurados y se usa desde el reinicio autenticado. La regresión autenticada exige `googleSynced: true` al guardar, además de comprobar los cambios y la recuperación ante una respuesta vacía.

`HOUSE_PLANNER_GOOGLE_CLIENT_ID`, `HOUSE_PLANNER_GOOGLE_CLIENT_SECRET`, `HOUSE_PLANNER_GOOGLE_TOKEN_KEY` (32 bytes en hexadecimal) y `HOUSE_PLANNER_PUBLIC_URL`. Credenciales en Secret Manager, tokens OAuth cifrados por proyecto/usuario. OAuth pide únicamente `drive.file`; callback `/api/google-sheets/callback`. La cuenta del propietario mantiene el archivo compartido del proyecto; crear la vinculación requiere administrador. El acceso directo en Google sigue los permisos de Drive.

Los documentos de `housePlannerGoogleBudgets` guardan el archivo, carpeta, propietario y última versión sincronizada. Los XLSX de Storage son instantáneas para recuperación y alimentan los cálculos del panel. El límite de sincronización es 5 MB y 5000 filas. Se rechaza contenido no compatible y fórmulas con importes inválidos.
