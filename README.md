# AutoChat

Un chat de escritorio en español con una persona simulada. Puede iniciar conversaciones sin un horario fijo, recordar lo que le cuentas y seguir funcionando desde la bandeja cuando cierras la ventana.

## Ejecutar en Linux

Requisitos para desarrollar: Linux, Node.js 22.13+ o 24+, npm y una sesión gráfica. KDE proporciona la bandeja y las notificaciones. Sin un servidor de notificaciones, los mensajes sin leer siguen indicados en la bandeja. Activa un llavero como KWallet o Secret Service para guardar claves nuevas.

```sh
npm ci
npm run dev
```

El onboarding permite elegir nombre, pronombre, carácter y proveedor. También puedes cambiar la conexión desde **Ajustes**:

| Proveedor | URL base habitual | Operación |
| --- | --- | --- |
| Anthropic Messages | `https://api.anthropic.com` | `POST /v1/messages` |
| TokenHarbor (perfil de Anthropic Messages) | `https://tokenharbor.ai` | `POST /v1/messages` |
| OpenAI Chat Completions | `https://api.openai.com` | `POST /v1/chat/completions` |
| OpenAI Responses | `https://api.openai.com` | `POST /v1/responses` |

Introduce un modelo compatible con la operación elegida. El perfil inicial de TokenHarbor propone `deepseek-v4.1-flash:free` y, solo si lo eliges, permite importar `TOKENHARBOR_API_KEY` desde el archivo `litellm/env` bajo `XDG_CONFIG_HOME` o `~/.config`. La app no ejecuta el archivo ni consulta `/v1/models`. **Probar conexión** solo envía una frase de prueba con el modelo y la credencial elegidos; no guarda cambios ni envía historial. La URL base debe usar HTTPS (sin credenciales, parámetros, fragmentos ni redirecciones); en desarrollo se admite `http://localhost`. Puedes incluir `/v1`, pero no la ruta completa de la operación.

## Uso diario

- Envía con **Enter**; usa **Shift+Enter** para un salto de línea. El saludo inicial se programa a los 30–90 segundos, más el tiempo de la red y de escritura, si no escribes primero.
- Cerrar la ventana deja AutoChat en la bandeja por defecto. **Silenciar** desactiva avisos y aplaza las preguntas sobre hilos; **Pausar** detiene la actividad y conserva los mensajes pendientes de las últimas 24 horas para una respuesta conjunta. **Salir** cierra la aplicación.
- **Hilos abiertos** muestra temas pendientes que la IA detectó en lo que le contaste. Puede retomar uno entre 1 y 5 días después, si el chat lo permite. Si no respondes a esa pregunta, puede hacer un único seguimiento al menos un día después. Puedes cerrar un hilo antes; los que siguen abiertos se descartan a los 21 días.
- **Lo que recuerda** muestra el mensaje de origen y, si está disponible, la confianza estimada por el modelo. Puedes editar o borrar recuerdos. Borrar un recuerdo cierra su hilo asociado, pero no borra el mensaje de origen del historial. **No sacar** permite indicar una palabra o frase: se omiten las coincidencias literales (sin distinguir mayúsculas ni acentos), el mensaje de origen y las respuestas asociadas. Este filtro no reconoce todos los sinónimos o alusiones y no revoca datos enviados anteriormente.
- Puedes reiniciar toda la relación sin borrar el historial. Un bloqueo simulado puede terminar con una disculpa, al retomar la conversación con calma después de varios días o al reiniciar la relación.
- **Ajustes** permite exportar el historial como JSON, borrar datos locales y activar el inicio de sesión mediante el archivo XDG `autostart/autochat.desktop`.

## Privacidad y límites

AutoChat no es una persona ni tiene sentimientos. No observa la actividad fuera de su ventana. El estado, la memoria y el historial se guardan en `userData` (normalmente `~/.config/AutoChat` en Linux). Para generar mensajes, la URL activa recibe hasta 40 mensajes recientes (hasta 1.600 caracteres de texto por mensaje), identificadores de mensajes del usuario para atribuir recuerdos e hilos, recuerdos seleccionados y contexto de la persona y la relación. Cuando corresponde, también recibe resúmenes de hilos abiertos. Evita compartir datos que no quieras enviar al proveedor. Una exportación incluye el chat, pero no las claves ni el almacén de recuerdos.

Se conserva una credencial por proveedor, cifrada con el llavero y vinculada a la URL con la que se guardó. Se usa en la cabecera de autenticación, no en el prompt; la interfaz no puede volver a leer su valor. `logs/main.log` guarda estados y contadores de tokens, no credenciales, mensajes ni errores crudos del proveedor.

Al actualizar desde v0.1, se conservan el historial, la relación y los recuerdos. La clave de TokenHarbor se migra a Anthropic Messages. Si v0.1 la había guardado sin cifrar, AutoChat intenta cifrarla al arrancar. Hasta que esté disponible el llavero, se conserva la clave heredada en el archivo privado (permisos `0600`); no se crean claves nuevas en texto plano.

## Pruebas y distribución

```sh
npm test
npm run simulate -- --days 30
npm run build
npm run dist
```

`npm run dist` genera el AppImage y el `.deb` en `dist/`. El AppImage se ejecuta con permiso de ejecución (requiere FUSE, o se puede arrancar con `--appimage-extract-and-run`). En Debian o Ubuntu, instala el `.deb` con `sudo apt install ./dist/autochat_0.2.0_amd64.deb`. En CachyOS, usa el AppImage. El inicio automático apunta al AppImage que estés ejecutando: si lo mueves, vuelve a activar la opción desde su nueva ubicación.

Para pruebas manuales usa un perfil separado con `XDG_CONFIG_HOME="$(mktemp -d)" AUTOCHAT_TIME_SCALE=60 npm run dev`. El factor acelera los tiempos simulados, no los tiempos de red. Comprueba el saludo con la ventana oculta, los recibos, las reglas de silencio y el cierre de hilos desde **Relación**. Las pruebas automatizadas ejercitan los tres protocolos con respuestas simuladas y un servidor HTTP local; no consumen créditos.
