# Prompt: Plugin WordPress "Consultoras Estrella" (PHP 7.1)

Copia todo lo que está debajo de la línea y pégalo en la IA que va a construir el plugin.

---

Actúa como desarrollador senior de WordPress. Construye un plugin llamado **"MK Consultoras Estrella"** que replique EXACTAMENTE el módulo "Consultoras Estrella" de nuestro dashboard Visión Rosa (visionrosa.com), para Mary Kay República Dominicana. No inventes reglas, montos ni textos: usa solo lo que está en este documento. Si algo falta o es ambiguo, pregunta antes de asumir.

## 1. Restricciones técnicas (obligatorias)

- **PHP 7.1** como versión máxima. Prohibido: propiedades tipadas, arrow functions `fn()`, operador `??=`, `match`, argumentos nombrados, spread con claves de string, `str_contains`/`str_starts_with`, constructor promotion, enums. Permitido: `??`, tipos de parámetros/retorno escalares, tipos nullable (`?string`), `void`, `iterable`, `[]`.
- WordPress 5.x o superior. Sin Composer ni dependencias externas; todo en el plugin.
- Seguridad: `ABSPATH` check en cada archivo, nonces en todo formulario/AJAX, `current_user_can()` en cada acción de administración, sanitizar entradas (`sanitize_text_field`, `absint`, `esc_url_raw`) y escapar salidas (`esc_html`, `esc_attr`, `esc_url`). Consultas con `$wpdb->prepare()`.
- Prefijo `mkest_` para funciones, opciones, tablas, hooks y shortcodes. Clases con namespace opcional; autoload simple propio.
- Textdomain `mk-estrellas`, textos en español (es_DO). Todo string visible pasa por `__()`/`esc_html__()`.
- Estilos y JS propios, encolados solo en las páginas donde se usa el shortcode. Diseño responsive (móvil primero), paleta rosa/morado de Mary Kay, tarjetas con bordes redondeados y sombras suaves. Sin librerías externas de gráficos; usa HTML/CSS/SVG.
- Estructura sugerida:
  ```
  mk-estrellas/
    mk-estrellas.php            (bootstrap, activación, constantes)
    includes/class-calculator.php   (reglas puras, sin WordPress)
    includes/class-data-source.php  (interfaz + implementaciones)
    includes/class-config.php       (premios editables)
    includes/class-shortcodes.php
    includes/class-admin.php
    includes/class-rest.php
    assets/css/mkest.css, assets/js/mkest.js
    languages/
  ```

## 2. Qué hace el módulo

Programa de incentivos **trimestral e individual**: según la **compra Bruta personal** de cada consultora/directora en el trimestre, alcanza un nivel Estrella y recibe un bono de regalo. Hay además dos bonos extra (Estrellas Constantes y Directoras Estrellas).

### 2.1 Trimestres fijos de Mary Kay (NO son los calendario)

| Trimestre | Meses |
|---|---|
| T1 | 1 dic (año anterior) – fin de febrero |
| T2 | 1 mar – 31 mayo |
| T3 | 1 jun – 31 agosto |
| T4 | 1 sep – 30 noviembre |

- **Año Mary Kay** `Y`: T1 empieza en diciembre de `Y-1`. Diciembre de 2026 pertenece al T1 del año Mary Kay **2027**.
- Dada una fecha: dic → (año+1, T1); ene–feb → (año, T1); mar–may → T2; jun–ago → T3; sep–nov → T4.
- Límites: usa `[inicio, fin)` (fin exclusivo, primer día del mes siguiente).
- Etiquetas: `T1 2027 (Dic 2026 - Feb 2027)`, `T2 2026 (Mar - May)`, `T3 2026 (Jun - Ago)`, `T4 2026 (Sep - Nov)`.
- Zona horaria de referencia: America/Santo_Domingo.

### 2.2 Niveles (por compra BRUTA del trimestre, de la persona sola, no de su unidad)

| Nivel | Mínimo bruta trimestre (RD$) | Bono de regalo por defecto (RD$) |
|---|---|---|
| Zafiro | 180,000 | 2,000 |
| Rubí | 240,000 | 3,000 |
| Diamante | 300,000 | 4,000 |
| Esmeralda | 360,000 | 5,000 |
| Perla | 480,000 | 6,000 |
| Perla Plus | 600,000 | 7,000 |

- El nivel es el **más alto** cuyo mínimo se alcanza (`bruta >= minimo`). Si no llega a 180,000 → "Sin nivel aún".
- "Siguiente nivel" = primer nivel con mínimo mayor a la bruta actual; `faltante = round(minimo - bruta)`. Si ya está en Perla Plus no hay siguiente.
- Bruta = con ITBIS. La Neta (`bruta / 1.18`) solo se muestra de forma informativa; **la clasificación usa siempre Bruta**.
- Descripción de todos los bonos por defecto: "Bono de regalo".

### 2.3 Cómo se calcula la compra Bruta de un trimestre

Para cada persona, suma por mes dentro del trimestre:

```
bruta_mes = SUM(ventas con estado distinto de 'cancelled')
          - SUM(notas de crédito con cancelled = false Y excluidoManual = false)
bruta_trimestre = MAX(0, suma de los 3 meses)
```

El resultado nunca es negativo. Agrupa por mes calendario de la fecha del documento (fecha de venta / fecha de la nota de crédito).

### 2.4 Estrellas Constantes (5.º bono anual)

Si la persona alcanza **cualquier** nivel Estrella en **los 4 trimestres** del mismo año Mary Kay → logra "Estrellas Constantes". Solo se considera logrado cuando los 4 trimestres ya terminaron y todos fueron cumplidos. Monto/descripción/imagen configurables (por defecto monto 0, vacío).

Estado de cada trimestre:
- `en_curso`: la fecha actual es anterior al fin del trimestre.
- `completado_cumplido`: terminó y tiene nivel.
- `completado_incumplido`: terminó y no tiene nivel.

### 2.5 Directoras Estrellas (bono de UNIDAD)

Solo para directoras. Se cuenta cuántas personas de su unidad (**ella misma + sus consultoras directas, sin duplicarla**) alcanzaron cualquier nivel Estrella en el trimestre actual (`conEstrella`).

```
si conEstrella >= 5:
    bono = montoBase + MAX(0, conEstrella - 5) * montoAdicional
si no:
    bono = 0 ; faltanteParaBono = 5 - conEstrella
```

Valores por defecto: `montoBase = 15,000`, `montoAdicional = 2,500`, descripción "Bono canjeable en tiendas del grupo CCN". Configurables, con imagen opcional.

## 3. Fuente de datos (abstráela)

El plugin NO debe depender de una sola fuente. Crea una interfaz `MKEST_Data_Source` con estos métodos y una implementación seleccionable en Ajustes:

```php
interface MKEST_Data_Source {
    // Mapa sapUserId => [ 'YYYY-MM' => monto_bruto_neto_de_NC (float) ] entre $start (incl.) y $end (excl.)
    public function get_monthly_bruta(array $sap_ids, DateTime $start, DateTime $end): array;
    // Datos de la persona actual: sapUserId, nombre, rol ('directora'|'consultora'|'diq'|'iniciadora'), nombre de unidad
    public function get_person_by_wp_user(int $wp_user_id): ?array;
    // Miembros de la unidad de una directora (sin incluirla): [ ['sapUserId'=>..., 'name'=>...], ... ]
    public function get_unit_members(string $director_sap_id): array;
    // Todas las personas y directoras (para el ranking de administración)
    public function get_all_people(): array;
}
```

Implementaciones:
1. **API Visión Rosa (recomendada, por defecto):** consume la API del dashboard con `wp_remote_get`. URL base configurable en Ajustes (hoy `https://alert-eagerness-production-8cbb.up.railway.app/api`). Endpoints existentes:
   - `GET /estrellas/me` → resumen individual (ver §5.1).
   - `GET /estrellas/unidad` → vista de directora (§5.2).
   - `GET /estrellas/ranking` → Super Admin (§5.3).
   - `GET /estrellas/config` y `PUT /estrellas/config` → premios.
   Autenticación: `Authorization: Bearer <JWT>`. El JWT lo firma Mary Kay DO (este mismo WordPress) con el secreto compartido; el payload debe incluir `sapUserId`. Pregúntame el formato exacto del JWT y de dónde sale el `sapUserId` de cada usuario WP (meta de usuario) antes de implementar esta parte. Cachea las respuestas con transients (5 minutos) y maneja errores/timeouts con mensaje amigable.
2. **Tablas locales (alternativa):** si la compra ya existe en la base de WordPress, implementa la misma interfaz leyendo de tablas locales. Pregúntame los nombres reales de tablas/columnas; no los inventes.

Toda la lógica de reglas (§2) debe vivir en `class-calculator.php` como funciones **puras** (sin llamadas a WordPress), con pruebas manuales de ejemplo en un comentario o archivo `tests/`. La implementación por API puede delegar el cálculo al servidor, pero el calculador local debe existir y dar el mismo resultado.

## 4. Roles y quién ve qué

- **Consultora / Directora / DEC / Iniciadora (cualquier usuario logueado con `sapUserId`):** su vista individual.
- **Directora (y DEC en proceso):** además la vista de unidad (§5.2).
- **Super Admin (capacidad `manage_options` o rol propio `mkest_manager`):** ranking global y edición de premios.
- Usuarios sin sesión: mensaje "Inicia sesión para ver tu progreso" con enlace al login.

## 5. Pantallas (shortcodes)

### 5.1 `[mkest_mi_progreso]` — vista individual

Mostrar:
- Encabezado: título del trimestre actual (etiqueta §2.1) y el **badge del nivel actual** (colores por nivel: Zafiro azul, Rubí rosa-rojo, Diamante cian, Esmeralda verde, Perla morado, Perla Plus ámbar con icono de corona; los demás con icono de gema) o "Sin nivel aún".
- Compra bruta del trimestre (formato `RD$ 123,456`, sin decimales, locale es-DO) y neta informativa.
- Barra de progreso hacia el siguiente nivel, con "Te faltan RD$ X para <Siguiente>". Si ya es Perla Plus: mensaje de felicitación.
- Tarjeta del **premio actual** y del **premio siguiente** (imagen, monto, descripción).
- Tabla/línea de tiempo con los **4 trimestres del año Mary Kay** (bruta, nivel, estado: en curso / cumplido / incumplido).
- Tarjeta **Estrellas Constantes**: progreso X/4 trimestres cumplidos y si ya lo logró; muestra su premio configurado.
- Tabla de referencia con los 6 niveles, sus mínimos y bonos.

### 5.2 `[mkest_mi_unidad]` — solo directoras

- Etiqueta del trimestre y nombre de la unidad.
- Contador `conEstrella` y barra hacia 5. Si le faltan: "Faltan N consultoras con nivel Estrella para tu bono". Si ya cumple: monto del bono calculado (§2.5) con el desglose base + adicionales.
- Tabla de miembros (incluida la directora, marcada) ordenada por bruta descendente: nombre, bruta, badge de nivel.
- Premio "Directoras Estrellas" (imagen + descripción).
- Si el usuario no es directora: mensaje de acceso restringido (equivalente a HTTP 403).

### 5.3 Administración (menú "Consultoras Estrella" en el panel WP)

Solo `manage_options`. Tres pestañas:
1. **Ranking:** trimestre actual; total de personas con nivel / total de personas; conteo por cada uno de los 6 niveles; tabla de personas con nivel (nombre, rol, unidad, bruta, nivel) ordenada por bruta; tabla de unidades (directora, unidad, miembros, conEstrella, bono) ordenada por conEstrella descendente. Exportar a CSV (con BOM UTF-8 para Excel).
2. **Premios:** formulario para editar, por cada uno de los 6 niveles, monto, descripción e imagen (selector de medios de WordPress); y lo mismo para "Directoras Estrellas" (`montoBase`, `montoAdicional`, descripción, imagen) y "Estrellas Constantes" (monto, descripción, imagen). Guardar en `wp_options` (clave `mkest_config`), con los valores por defecto de §2.2, §2.4 y §2.5 como respaldo si falta algún campo. Las **imágenes** se guardan como ID de adjunto/URL, no como base64.
3. **Ajustes:** fuente de datos (API / tablas locales), URL base de la API, tiempo de caché, interruptor global para activar/desactivar el módulo (si está desactivado, los shortcodes muestran "Módulo no disponible por ahora" y el menú no aparece).

Los **umbrales de nivel** no se editan desde la UI (son los oficiales del folleto "Trayectoria Profesional y Compensaciones", edición dic-2025); déjalos como constante en código fácil de cambiar.

## 6. REST API interna del plugin

Namespace `mk-estrellas/v1`, con `permission_callback` real (nunca `__return_true` en datos de personas):
- `GET /me`, `GET /unidad`, `GET /ranking` (admin), `GET /config` (usuario logueado), `PUT /config` (admin).
- Respuestas con la misma forma que la API de Visión Rosa:
  - `/me`: `{ sapUserId, name, role, trimestreActual, siguienteNivel, premioActual, premioSiguiente, trimestresAnio[4], estrellaConstanteLogrado, configEstrellasConstantes, niveles[] }` donde cada trimestre es `{ q, label, bruta, neta, nivel, nivelNombre, estado }`.
  - `/unidad`: `{ quarterLabel, unitName, miembros[], conEstrella, faltanteParaBono, bono, config }`.
  - `/ranking`: `{ quarterLabel, totalConNivel, totalPersonas, porNivel, personas[], unidades[] }`.

## 7. Entregables

1. Código completo del plugin, archivo por archivo, listo para zip e instalar.
2. Instrucciones de instalación y de configuración inicial (qué meta de usuario guarda el `sapUserId`, cómo apuntar a la API, cómo crear las páginas con los shortcodes).
3. Lista de casos de prueba con resultados esperados, mínimo:
   - Bruta 179,999 → sin nivel, faltan 1 para Zafiro; 180,000 → Zafiro; 600,000 → Perla Plus sin siguiente.
   - Compras 200,000 y nota de crédito 30,000 el mismo trimestre → bruta 170,000 → sin nivel.
   - Nota de crédito mayor que las ventas → bruta 0 (nunca negativa).
   - 15 de diciembre de 2026 → T1 del año Mary Kay 2027; 1 de marzo → T2; 31 de agosto → T3; 1 de septiembre → T4.
   - Directora con 5 estrellas en la unidad → bono 15,000; con 7 → 15,000 + 2 × 2,500 = 20,000; con 4 → 0 y faltan 1.
   - Estrellas Constantes: 4/4 trimestres cerrados con nivel → logrado; con un trimestre en curso → no logrado aún.
4. Verifica que el código no use nada posterior a PHP 7.1 (revísalo línea por línea antes de entregar).

Antes de escribir código, responde con las preguntas pendientes (formato del JWT, origen del `sapUserId`, nombres de tablas si usas la fuente local) y confirma tu plan de archivos.
