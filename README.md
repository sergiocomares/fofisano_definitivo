# Fofisano Definitivo

Aplicación estática para entrenar y consultar el historial existente de Google Sheets. No crea hojas, pestañas, cabeceras ni registros iniciales.

## Preparar el backend con la hoja existente

1. Utiliza tu hoja **FOFISANO_DEFINITIVO**, sin crear otra. Copia su ID de la URL: está entre `/d/` y `/edit`. La pestaña existente debe llamarse `HISTORIAL` y tener en A–F, en ese orden, las cabeceras exactas `FECHA`, `EJERCICIO`, `SERIE`, `PESO_KG`, `REPETICIONES`, `OBSERVACIONES`. No cambies ni reorganices sus filas. Si el título de la hoja o las cabeceras no coinciden, la API informa del error y no escribe.
2. En el proyecto existente de [Google Apps Script](https://script.google.com/), sustituye el contenido de `Code.gs` por el de `backend/Code.gs`. Sustituye también cualquier `Inicializacion.gs` antiguo por el archivo `backend/Inicializacion.gs` de este proyecto, que solo contiene comentarios. **No ejecutes el inicializador antiguo**: creaba pestañas y no es compatible con tu hoja. Si existen otras versiones antiguas de estas funciones en el proyecto Apps Script, elimínalas del proyecto de script, no de la hoja.
3. En **Configuración del proyecto → Propiedades del script**, comprueba:
   - `SPREADSHEET_ID`: el ID **existente**, sin cambiarlo si ya es correcto.
   - `API_KEY`: una clave privada aleatoria de al menos 32 caracteres. Conserva la existente si cumple ese requisito. Si necesitas crear una, puedes generar 64 caracteres hexadecimales en la consola del navegador con `Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("")`. Guárdala en un gestor de contraseñas; no la publiques.
4. Guarda el proyecto. Ve a **Implementar → Administrar implementaciones**, edita la implementación web existente y selecciona una **nueva versión**. Si aún no tienes implementación, usa **Implementar → Nueva implementación → Aplicación web**. Elige **Ejecutar como: yo** y acceso **Cualquier usuario**. Autoriza el acceso a la hoja si Google lo solicita. Copia la URL HTTPS terminada en `/exec`, no `/dev`.
5. En `config.js`, configura `backendUrl` con esa URL. No incluyas la clave ni el ID de la hoja en los archivos públicos. Publica los archivos en GitHub y activa **Settings → Pages → Deploy from a branch**, seleccionando la rama y la raíz del proyecto. Abre la URL HTTPS publicada.
6. Introduce la clave en la pantalla de conexión. Verifica primero que aparece el historial previo sin cambios. Después, solo cuando quieras añadir una serie real, guárdala y comprueba su nueva fila en `HISTORIAL`; vuelve a cargar la página y comprueba la evolución. Prueba también desde tu móvil.

**La conexión real y CORS no se han verificado sin tu despliegue.** Si falla, revisa la URL `/exec`, la nueva versión desplegada, la autorización, las propiedades, la consola del navegador y las cabeceras de la hoja. La aplicación envía `POST` HTTPS con `Content-Type: text/plain`, sigue las redirecciones y exige JSON legible; no utiliza `no-cors`. Si el despliegue no proporciona respuestas CORS legibles, se necesitaría un intermediario HTTPS con CORS y autenticación o servir el frontend desde Apps Script. Una respuesta opaca no confirma ningún guardado.

## Instalar y actualizar en el móvil

- Publica los archivos nuevos y modificados en la rama configurada para GitHub Pages; no es necesario modificar ni volver a desplegar Apps Script para este rediseño. Espera a que termine el despliegue de Pages.
- En Android, abre la URL HTTPS en Chrome y utiliza **Instalar aplicación** o **Añadir a pantalla de inicio**. En iPhone, abre la URL en Safari y elige **Compartir → Añadir a pantalla de inicio**. La disponibilidad de pantalla completa depende del navegador y del sistema.
- El service worker guarda únicamente recursos estáticos de la interfaz. No almacena `config.js`, respuestas de la API ni la clave. Tras la primera visita, parte de la interfaz puede abrirse sin conexión, pero para conectar y guardar series se necesita internet y una respuesta real del backend. Los borradores locales no se envían automáticamente.
- Si tras actualizar Pages aún ves la versión anterior, cierra las pestañas de la aplicación y vuelve a abrirla para que se active el nuevo service worker. En desarrollo local usa un servidor HTTP en `localhost`; abrir directamente `index.html` no permite instalar la PWA.
- La PWA ajusta el tamaño automáticamente si el teléfono informa de un viewport de escritorio más ancho que su ventana. Si sigue viéndose reducida, desactiva «Sitio para ordenadores» en Chrome, cierra y vuelve a abrir la aplicación; si es necesario, vuelve a instalarla.

## Qué se guarda y dónde

- **Modo invitado:** entra sin clave desde la pantalla de conexión. El perfil, las sesiones y las series son ficticios, se mantienen solo en memoria y se descartan al salir o recargar. Puedes reiniciarlos desde **Perfil → Gestión del historial**. No se lee el almacenamiento personal ni se realizan peticiones al backend; para usarlo sin internet, los recursos de la aplicación deben estar disponibles localmente.
- **Google Sheets:** cada serie nueva se añade al final de `HISTORIAL`, exactamente en las columnas A–F. No se actualizan ni borran filas existentes. Las observaciones de una serie creada por la aplicación incluyen una línea con `Molestias: sí/no` y un identificador técnico `[FS1:…]`, utilizado para reconocer reintentos y relacionar correcciones. El texto introducido se conserva a continuación.
- **Correcciones:** al guardar de nuevo una serie de una sesión accesible desde este dispositivo se añade otra fila; la fila anterior permanece intacta. La aplicación usa la corrección más reciente de esa serie para la carga actual y muestra todas las filas en la evolución. Los registros anteriores sin identificador se muestran tal cual y no se modifican desde la aplicación.
- **En este dispositivo:** perfil, material disponible, catálogo incluido en `data.js`, sesiones, observaciones de sesión y borradores. No se sincronizan entre dispositivos. Borrar los datos del navegador los elimina; las series confirmadas en Sheets permanecen. La aplicación intenta recuperar la sesión en curso tras cerrar la página. Los datos locales pueden incluir molestias, por lo que conviene usar un dispositivo de confianza.
- **Sin conexión:** no se informa de un guardado exitoso sin respuesta válida. Un borrador y su identificador de operación se conservan localmente para poder reintentar sin añadir una fila duplicada. Si el usuario cambia el borrador después de un resultado incierto, puede usar **Restablecer datos del guardado pendiente** y reintentar antes de cambiarlo o sustituir el ejercicio: la petición anterior podría haberse guardado.

## Gestión del historial

En **Perfil → Gestión del historial**:

- **Limpiar historial de la aplicación** oculta los registros y las cargas anteriores, reinicia las estadísticas y aparta las sesiones locales antiguas de las vistas y de la generación de entrenamientos. No borra filas de Sheets. La sesión en curso y sus borradores se conservan; al continuarla, sus series ya guardadas siguen disponibles para evitar duplicados.
- **Reiniciar estadísticas** empieza un nuevo período para los contadores y la evolución, pero mantiene visibles los entrenamientos y las cargas históricas.
- **Restaurar historial y estadísticas** quita los filtros y recupera las sesiones apartadas en este dispositivo. Las sesiones locales se mantienen en un archivo local para poder restaurarlas; no se sincronizan con otros dispositivos.

Cada acción pide confirmación y consulta el historial en modo lectura para establecer el punto de corte; si falla la lectura o el almacenamiento local, no confirma el cambio. Los cortes se conservan al recargar y se aplican por número de fila, por lo que también ocultan registros antiguos sin fecha. Las nuevas filas añadidas después del corte aparecen normalmente. Esto supone que las filas existentes no se reordenen ni eliminen externamente. La gestión solo afecta a este navegador: borrar sus datos también elimina los filtros y el archivo local.

Por seguridad, las molestias registradas se siguen teniendo en cuenta al excluir ejercicios, aunque su historial esté oculto. El perfil, el catálogo, la clave y la hoja no se borran ni modifican.

## Uso y datos históricos

- Escoge tren superior, inferior, Full Body, cardio, calistenia o personalizado. En cada modalidad elige 6, 8 o 10 ejercicios y usa **Entrenamiento aleatorio** o selecciona manualmente esa cantidad. En **Personalizado** también eliges los grupos musculares. Antes de generar se consulta el historial; la variedad tiene en cuenta sesiones y registros recientes, y Full Body distribuye ejercicios entre tren superior e inferior. Si no hay suficientes ejercicios permitidos para la cantidad elegida, la aplicación lo indica; revisa el material y las restricciones o elige una cantidad menor. No se rellenan pesos automáticamente.
- En **Calistenia**, indica qué material hay ese día: el suelo está incluido, pero las barras, paralelas y apoyos elevados solo se usan si los marcas. El material elegido se guarda con la sesión, sin modificar el perfil de gimnasio. Las dominadas y el remo invertido están restringidos por precaución, incluso si hay barras o asistencia, por lo que el generador no incluye tirón mientras permanezcan restringidos. Las elevaciones de rodillas del catálogo se realizan desde el suelo.
- En cualquier sesión activa, **Cambiar ejercicio** y **No puedo realizarlo** sustituyen la propuesta actual. Se busca primero el mismo grupo muscular; si no hay opciones, puedes elegir otro compatible. Los ejercicios descartados no vuelven a proponerse en esa sesión y las alternativas no se presumen seguras. Si no quedan opciones, la aplicación lo indica. Si hay series guardadas, se pide confirmación: permanecen en Sheets y en el historial, donde se pueden corregir mediante **Corregir [ejercicio]**. Los datos sin guardar requieren confirmación antes de descartarlos; una operación sin confirmar debe reintentarse antes de sustituir el ejercicio. **Ir al siguiente** navega por la sesión sin sustituir ejercicios.
- Se muestran las cargas realmente presentes en `HISTORIAL`. Los nombres `Prensa piernas`, `Extensión cuádriceps`, `Press hombro máquina` y `Pullover` se reconocen también con los nombres equivalentes del catálogo. No se insertan las referencias conocidas ni se inventan fechas, cargas, repeticiones o récords. Los rangos se muestran como texto; una nota `por lado` se conserva. Si la hoja no contiene esa precisión, la aplicación no la supone. Para la última carga se priorizan las fechas reconocibles; entre registros sin fecha se utiliza el orden de las filas, que no garantiza su orden cronológico.
- Cada ejercicio permite seleccionar una serie, introducir peso, repeticiones, observaciones opcionales y molestias, y guardarla individualmente. Pulsar de nuevo sin cambiar una serie ya guardada no crea una fila duplicada. Para cardio, indica `0` kg y los minutos en el campo correspondiente; se guardan en la columna `REPETICIONES`. El botón **Copiar entrenamiento** está en las opciones de la sesión. El temporizador es opcional y permite pausar, reiniciar y elegir 60, 90, 120 o 180 segundos, además de un tiempo personalizado.
- En calistenia, deja el lastre vacío si no utilizas peso adicional. Para mantener la API existente, se guarda `0` en `PESO_KG` con el significado **sin lastre**, no como peso corporal; el valor introducido de repeticiones o segundos se guarda en `REPETICIONES`. Una marca en `OBSERVACIONES` identifica la unidad y conserva la asistencia y la nota. La interfaz vuelve a mostrar esos datos con su significado y no compara series asistidas como récords de carga. Las seis columnas existentes no cambian.
- Jalón amplio, pullover y remo permanecen excluidos por precaución, con independencia del perfil. También se restringe un ejercicio con molestias registradas mediante la aplicación o una observación histórica explícita `Dolor: sí` / `Molestias: sí`. Una corrección posterior de una serie creada por la aplicación puede modificar esa marca sin borrar la fila previa. No se consideran seguras automáticamente las alternativas ni los cambios de agarre; deja de realizar un movimiento doloroso y consulta a un profesional si persisten las molestias.

## API y seguridad

Todas las operaciones exigen `API_KEY`; la clave se envía en el cuerpo HTTPS y permanece solo en memoria del navegador. La respuesta es `{ok: true, data}` o `{ok: false, error}`:

| Acción | Datos | Resultado |
|---|---|---|
| `bootstrap` o `getHistory` | `{}` | Todas las filas no vacías de A–F. |
| `getExerciseHistory` o `getEvolution` | `{exercise}` | Filas del ejercicio, incluidas variantes de nombre conocidas. |
| `getLatest` | `{}` | Última carga conocida por ejercicio. |
| `saveSet` | `{set}` | Añade o confirma un reintento de la misma operación. |

El despliegue debe ser público para que GitHub Pages pueda acceder; la clave es una credencial portadora. Quien la conozca puede leer el historial y añadir registros. No hay bloqueo de intentos ni autenticación multifactor en esta API; no es adecuada para datos que requieran garantías fuertes. Mantén la hoja privada, usa una clave aleatoria de 256 bits y cámbiala si sospechas una filtración. No compartas la clave en el repositorio, capturas ni mensajes.

## Pruebas

Ejecuta `node --test tests\*.test.js` con Node.js. Las pruebas utilizan exclusivamente una hoja simulada de seis columnas y comprueban lecturas, escritura, reintentos, evolución, datos incompletos, conservación de filas y errores de conexión. No acceden a tu hoja real ni sustituyen la comprobación manual del despliegue.
